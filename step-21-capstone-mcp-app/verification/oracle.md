# Independent business cases

Use a disposable test company with no orders. Verify empty sales. Under UTC, sell three teas at 3.25 each one second before March 2024 and four bags of rice at 2.95 each at midnight on March 1. February must contain one order for 9.75 and March one for 11.80. Rice ranks first. A different company requesting these orders must see no rows.

[Executable checks](../tests-db/sales-oracle.test.ts) verify the values through the restricted connector. For browser evidence, compare the raw tool result and the rendered widget separately against those figures.

## Inventory acceptance

Start with one product per company at 1.00 per unit. Company A has 11 units and B has 22. Remove 11 in A. A now has one low-stock product, zero units and zero stock value. A purchase of three units totals 3.00. B must still have 22 units and must see no A purchase order. An invalid second line must roll back the entire purchase.

[Database cases](../tests-db/inventory.test.ts) · [Confirmation tests](../tests/inventory-confirmation.test.ts) · [Client criteria](../CLIENT.md)
