do $$ begin
  if exists (select 1 from pg_roles where rolname = 'connector_app') then
    execute 'grant select, insert, update, delete on inventory_suppliers, inventory_products, inventory_stock_movements, inventory_stock_levels, inventory_purchase_orders, inventory_purchase_order_items to connector_app';
  end if;
end $$;
