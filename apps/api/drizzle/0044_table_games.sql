INSERT INTO "addons" ("code", "name", "tagline", "category", "kind", "price", "interval", "unit", "trial_days", "status", "sort_order", "is_featured", "requires", "scope") VALUES
	('table_games', 'Games', 'Mini sudoku, food match and tic-tac-toe for guests while their order is made.', 'marketing', 'paid', '0', 'month', 'outlet', 0, 'draft', 65, false, '{table_qr}', 'pos')
ON CONFLICT ("code") DO NOTHING;
