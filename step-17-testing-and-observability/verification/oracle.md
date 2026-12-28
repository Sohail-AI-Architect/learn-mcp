# Independent business cases

Use a disposable test company with no orders. Verify empty sales. Under UTC, sell three teas at 3.25 each one second before March 2024 and four bags of rice at 2.95 each at midnight on March 1. February must contain one order for 9.75 and March one for 11.80. Rice ranks first. A different company requesting these orders must see no rows.

[Executable checks](../tests-db/sales-oracle.test.ts) verify the values through the restricted connector. For browser evidence, compare the raw tool result and the rendered widget separately against those figures.
