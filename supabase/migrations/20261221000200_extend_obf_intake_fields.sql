-- Extend private.valid_booking_draft to allow real-world OBF booking intake fields:
-- mobile, email, purchase_mode, financier_name, nominee_name, nominee_relation.

create or replace function private.valid_booking_draft(p_data jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  item record;
  value text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 16000 then
    return false;
  end if;

  for item in select * from jsonb_each(p_data) loop
    if item.key <> all(array[
      'customer_code','booking_number','enquiry_number','booking_date','tl_name',
      'gst_billing','registration_type','customer_name','communication_address',
      'contact_person','mobile','email','pin','model','suffix_1','suffix_2','colour_1','colour_2',
      'interior_colour','special_request','registration_same','registration_name',
      'registration_address','registration_pin','registration_model','registration_suffix',
      'registration_colour','requested_discount','existing_customer','discount_notes',
      'purchase_mode','financier_name','nominee_name','nominee_relation'
    ]) or jsonb_typeof(item.value) <> 'string' then
      return false;
    end if;

    value := item.value #>> '{}';
    if length(value) > (
      case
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
    perform (p_data->>'booking_date')::date;
  end if;

  if coalesce(p_data->>'registration_same','no') not in ('yes','no') then
    return false;
  end if;

  if p_data->>'registration_same' = 'yes' and (
    coalesce(p_data->>'registration_name','') <> coalesce(p_data->>'customer_name','') or
    coalesce(p_data->>'registration_address','') <> coalesce(p_data->>'communication_address','') or
    coalesce(p_data->>'registration_pin','') <> coalesce(p_data->>'pin','') or
    coalesce(p_data->>'registration_model','') <> coalesce(p_data->>'model','') or
    coalesce(p_data->>'registration_suffix','') <> coalesce(p_data->>'suffix_1','') or
    coalesce(p_data->>'registration_colour','') <> coalesce(p_data->>'colour_1','')
  ) then
    return false;
  end if;

  return true;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end $$;
