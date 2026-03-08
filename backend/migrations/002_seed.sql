-- PayRoute Seed Data
-- Balances stored in minor units (kobo for NGN: 1 NGN = 100 kobo)

-- System suspense account (used as counter-party for FX entries)
INSERT INTO accounts (id, owner_name, owner_email, account_type) VALUES
  ('00000000-0000-0000-0000-000000000001', 'PayRoute FX Suspense', 'fx@payroute.internal', 'system');

INSERT INTO account_balances (account_id, currency_code, balance) VALUES
  ('00000000-0000-0000-0000-000000000001', 'NGN', 100000000000),
  ('00000000-0000-0000-0000-000000000001', 'USD', 500000000),
  ('00000000-0000-0000-0000-000000000001', 'GBP', 500000000),
  ('00000000-0000-0000-0000-000000000001', 'EUR', 500000000);

-- Business accounts (Nigerian senders)
INSERT INTO accounts (id, owner_name, owner_email, account_type) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Adekunle Fashola Imports Ltd', 'adekunle@fashola.ng', 'business'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Ngozi Tech Solutions',         'ngozi@ngozitech.ng',  'business'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'Emeka & Sons Trading',         'emeka@emekasons.ng',  'business');

INSERT INTO account_balances (account_id, currency_code, balance) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'NGN', 50000000000),  -- 500,000 NGN
  ('aaaaaaaa-0000-0000-0000-000000000002', 'NGN', 25000000000),  -- 250,000 NGN
  ('aaaaaaaa-0000-0000-0000-000000000003', 'NGN',  5000000000);  --  50,000 NGN

-- Recipient accounts (foreign suppliers that exist in our system)
INSERT INTO accounts (id, owner_name, owner_email, account_type) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Global Supplier Co (USD)',   'supplier.usd@global.com', 'business'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'European Parts GmbH (EUR)',  'parts@europeanparts.de',  'business'),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'UK Machinery Ltd (GBP)',     'accounts@ukmachinery.uk', 'business');

INSERT INTO account_balances (account_id, currency_code, balance) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'USD', 0),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'EUR', 0),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'GBP', 0);