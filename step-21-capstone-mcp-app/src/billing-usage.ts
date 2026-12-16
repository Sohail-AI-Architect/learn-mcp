import { DurableObject } from "cloudflare:workers";

type UsageState = { month: string; used: number };

export class BillingUsage extends DurableObject {
  private get stateObj(): DurableObjectState { return this.ctx; }

  async checkAndConsume(month: string, limit: number, amount = 1): Promise<{ allowed: boolean; used: number; remaining: number; limit: number; month: string }> {
    // Single-threaded DO execution makes this atomic for concurrent calls to same org object.
    const current = (await this.stateObj.storage.get<UsageState>("usage")) ?? { month, used: 0 };
    const state = current.month === month ? current : { month, used: 0 };
    if (state.used + amount > limit) {
      return { allowed: false, used: state.used, remaining: Math.max(0, limit - state.used), limit, month };
    }
    state.used += amount;
    await this.stateObj.storage.put("usage", state);
    return { allowed: true, used: state.used, remaining: Math.max(0, limit - state.used), limit, month };
  }

  async getUsage(month: string): Promise<{ used: number; month: string }> {
    const current = (await this.stateObj.storage.get<UsageState>("usage")) ?? { month, used: 0 };
    if (current.month !== month) return { used: 0, month };
    return { used: current.used, month: current.month };
  }
}
