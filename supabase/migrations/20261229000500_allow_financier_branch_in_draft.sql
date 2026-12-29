-- Migration: 20261229000500_allow_financier_branch_in_draft.sql
-- Adds 'financier_branch' to private.valid_booking_draft allowed keys so SO booking draft saves
-- (which serialize all bookingFields including financier_branch) pass validation.

grant create on schema public, private to filesdigi_commands;

create or replace function private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 24000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','model_2','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','discount_items','existing_customer','discount_notes',
      'purchase_mode','financier_name','financier_branch','nominee_name','nominee_relation','likely_delivery_date'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
        when item.key = 'discount_items' then 4000
        when item.key in ('communication_address','special_request','registration_address','discount_notes') then 2000
        else 200
      end
    ) then
      return false;
    end if;
  end loop;

  if coalesce(p_data->>'gst_billing','') not in ('','yes','no')
     or coalesce(p_data->>'registration_type','') not in ('','permanent','temporary')
     or coalesce(p_data->>'existing_customer','') not in ('','yes','no')
     or coalesce(p_data->>'purchase_mode','') not in ('','cash','in_house_finance','own_finance') then
    return false;
  end if;

  if coalesce(p_data->>'booking_date','') <> '' then
    if p_data->>'booking_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'booking_date')::date;
    exception when others then
      return false;
    end;
  end if;

  if coalesce(p_data->>'likely_delivery_date','') <> '' then
    if p_data->>'likely_delivery_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      return false;
    end if;
    begin
      perform (p_data->>'likely_delivery_date')::date;
    exception when others then
      return false;
    end;
  end if;

  return coalesce(p_data->>'pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'registration_pin','') ~ '^$|^[0-9]{6}$'
     and coalesce(p_data->>'requested_discount','') ~ '^$|^[0-9]{1,8}(\.[0-9]{1,2})?$';
end $$;

alter function private.valid_booking_draft(jsonb) owner to filesdigi_commands;
revoke all on function private.valid_booking_draft(jsonb) from public, anon, authenticated, service_role;
revoke create on schema public, private from filesdigi_commands;

notify pgrst, 'reload schema';
