import { DurableObject } from "cloudflare:workers";

export type DraftItem = { product_id: string; quantity: number };
export type DraftOrder = {
  customer_id: string | null;
  items: DraftItem[];
  updatedAt: number;
};

type RateState = { count: number; windowStart: number };

const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

function emptyDraft(): DraftOrder {
  return { customer_id: null, items: [], updatedAt: Date.now() };
}

export class UserState extends DurableObject {
  private async getDraft(): Promise<DraftOrder> {
    const draft = await this.ctx.storage.get<DraftOrder>("draft");
    return draft ?? emptyDraft();
  }

  private async touchDraft(draft: DraftOrder): Promise<void> {
    draft.updatedAt = Date.now();
    await this.ctx.storage.put("draft", draft);
    await this.ctx.storage.setAlarm(Date.now() + DRAFT_TTL_MS);
  }

  async alarm(): Promise<void> {
    const draft = await this.ctx.storage.get<DraftOrder>("draft");
    if (!draft) return;
    if (Date.now() - draft.updatedAt >= DRAFT_TTL_MS) {
      await this.ctx.storage.delete("draft");
      // Leave rate-limit state alone; it expires by window logic.
    } else {
      // Draft was touched after alarm was set; reschedule.
      await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
    }
  }

  async addToDraft(input: { customer_id?: string; product_id: string; quantity: number }): Promise<DraftOrder> {
    const draft = await this.getDraft();
    if (input.customer_id) draft.customer_id = input.customer_id;
    const existing = draft.items.find((i) => i.product_id === input.product_id);
    if (existing) {
      existing.quantity += input.quantity;
    } else {
      draft.items.push({ product_id: input.product_id, quantity: input.quantity });
    }
    // cap total lines to keep draft small
    if (draft.items.length > 50) throw new Error("Draft cannot contain more than 50 lines. Remove an item or submit the draft.");
    await this.touchDraft(draft);
    return draft;
  }

  async setCustomer(customer_id: string): Promise<DraftOrder> {
    const draft = await this.getDraft();
    draft.customer_id = customer_id;
    await this.touchDraft(draft);
    return draft;
  }

  async viewDraft(): Promise<DraftOrder> {
    return this.getDraft();
  }

  async clearDraft(): Promise<{ cleared: true }> {
    await this.ctx.storage.delete("draft");
    return { cleared: true };
  }

  /** Returns the draft for submission without clearing it. */
  async getDraftForSubmit(): Promise<DraftOrder> {
    const draft = await this.getDraft();
    if (!draft.customer_id) {
      throw new Error("Draft is missing customer_id. Add a customer before submitting.");
    }
    if (draft.items.length === 0) {
      throw new Error("Draft has no items. Add at least one product before submitting.");
    }
    return draft;
  }

  /** Clears the draft only after the caller confirms the order was saved. */
  async markSubmitted(expectedUpdatedAt: number): Promise<{ cleared: boolean }> {
    const draft = await this.ctx.storage.get<DraftOrder>("draft");
    if (!draft) return { cleared: false };
    // Only clear if the draft wasn't changed since submission started.
    if (draft.updatedAt !== expectedUpdatedAt) return { cleared: false };
    await this.ctx.storage.delete("draft");
    return { cleared: true };
  }

  // --- Step 18: event subscriptions (per-user in DO) ---
  async listEventSubscriptions(): Promise<Array<{ eventType: string; createdAt: string }>> {
    const subs = await this.ctx.storage.get<Record<string, { eventType: string; createdAt: string }>>("eventSubscriptions");
    return Object.values(subs ?? {}).sort((a,b)=>a.eventType.localeCompare(b.eventType));
  }
  async subscribeEvent(eventType: string): Promise<Array<{ eventType: string; createdAt: string }>> {
    const subs = (await this.ctx.storage.get<Record<string, { eventType: string; createdAt: string }>>("eventSubscriptions")) ?? {};
    subs[eventType] = { eventType, createdAt: subs[eventType]?.createdAt ?? new Date().toISOString() };
    await this.ctx.storage.put("eventSubscriptions", subs);
    return this.listEventSubscriptions();
  }
  async unsubscribeEvent(eventType: string): Promise<Array<{ eventType: string; createdAt: string }>> {
    const subs = (await this.ctx.storage.get<Record<string, { eventType: string; createdAt: string }>>("eventSubscriptions")) ?? {};
    delete subs[eventType];
    await this.ctx.storage.put("eventSubscriptions", subs);
    return this.listEventSubscriptions();
  }

  async consumeWriteRateLimit(): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number; limit: number; windowSeconds: number }> {
    const now = Date.now();
    let state = await this.ctx.storage.get<RateState>("rate");
    if (!state || now - state.windowStart >= RATE_WINDOW_MS) {
      state = { count: 0, windowStart: now };
    }
    if (state.count >= RATE_LIMIT) {
      const retryAfterMs = Math.max(0, RATE_WINDOW_MS - (now - state.windowStart));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        limit: RATE_LIMIT,
        windowSeconds: RATE_WINDOW_MS / 1000,
      };
    }
    state.count += 1;
    await this.ctx.storage.put("rate", state);
    // No alarm needed for rate state; window resets on next check.
    return {
      allowed: true,
      remaining: Math.max(0, RATE_LIMIT - state.count),
      retryAfterSeconds: Math.ceil(Math.max(0, RATE_WINDOW_MS - (now - state.windowStart)) / 1000),
      limit: RATE_LIMIT,
      windowSeconds: RATE_WINDOW_MS / 1000,
    };
  }
}