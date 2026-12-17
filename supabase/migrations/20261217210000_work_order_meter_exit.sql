alter table public.maintenance_work_orders add column if not exists meter_exit_reading numeric;
alter table public.maintenance_work_orders add constraint maintenance_work_orders_meter_exit_valid check (meter_exit_reading is null or (meter_reading is not null and meter_exit_reading >= meter_reading and meter_exit_reading >= 0));
