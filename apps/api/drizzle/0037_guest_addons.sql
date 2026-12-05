INSERT INTO "addons" ("code", "name", "tagline", "category", "kind", "price", "interval", "unit", "trial_days", "status", "sort_order", "is_featured", "requires", "scope") VALUES
	('table_qr', 'Table QR', 'Guests scan the table''s QR to order, call a waiter and connect to Wi-Fi.', 'channels', 'paid', '0', 'month', 'outlet', 0, 'draft', 50, false, '{}', 'both'),
	('loyalty_card', 'Loyalty', 'Guests join from the table and earn a stamp on every paid bill.', 'marketing', 'paid', '0', 'month', 'outlet', 0, 'draft', 55, false, '{table_qr}', 'pos'),
	('review_qr', 'Reviews', 'A review QR for Google and private feedback straight to you.', 'marketing', 'paid', '0', 'month', 'outlet', 0, 'draft', 60, false, '{}', 'cloud')
ON CONFLICT ("code") DO NOTHING;
