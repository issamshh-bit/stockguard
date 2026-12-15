CREATE TABLE accounts (username text PRIMARY KEY, hash text NOT NULL, role text NOT NULL CHECK(role IN ('MANAGER','OPERATOR')));
CREATE TABLE products (id uuid PRIMARY KEY, sku varchar(60) NOT NULL UNIQUE, name varchar(120) NOT NULL, available bigint NOT NULL CHECK(available >= 0));
CREATE TABLE reservations (id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES products, quantity int NOT NULL CHECK(quantity > 0),
 status text NOT NULL CHECK(status IN ('PENDING','CONFIRMED','CANCELLED','EXPIRED')), expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor text NOT NULL);
CREATE INDEX reservation_expiry ON reservations (expires_at) WHERE status = 'PENDING';
CREATE TABLE movements (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id uuid NOT NULL REFERENCES products, type text NOT NULL, quantity int NOT NULL, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
