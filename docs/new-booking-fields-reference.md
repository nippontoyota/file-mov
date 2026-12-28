# New Booking File — Field, Dropdown & Validation Reference

Exact breakdown of the **New booking file** screen (`/bookings/new?as=so`), covering the Order ID lookup bar, all three visible intake sections (`File details`, `Booking customer`, `Vehicle preferences`), hidden preserved fields, dropdown menus, and post-save behavior.

---

## 0. Top Bar: Link by Order ID (CTDMS & Stock Blocking)

| Control | Element / Type | Behavior & Constraints |
|---|---|---|
| **Order ID Search Input** | Text input (`placeholder="Enter Order ID (e.g. ORD261001244)"`) | Auto-uppercases input; required before **Fetch Order** activates. |
| **Fetch Order** | Submit button (`disabled` when input empty or pending) | Looks up matching booking (prevents duplicates), CTDMS record, and Stock Blocking VIN/Engine for the branch and auto-fills `File details`, `Booking customer`, and `Vehicle preferences`. Highlights missing SO fields. |
| **Simulate Fill** | Button (temporary local preview) | Rotates through 3 synthetic customer/vehicle profiles (generating `ORD26100xxx`, `ENQ2603309xxx`, `customer_code`, today's date, customer identity, and vehicle preferences) **without** filling `Deal & discount`. |
| **+ Sync CTDMS Order** | Modal trigger | Opens dialog to manually cache a CTDMS order (`Order ID`, `Customer Name`, `Address`, `PIN`, `Booking Date`, `Model`, `Suffix`, `Colour`) and immediately auto-fills the form. |

---

## 1. File details

> *"Order ID is the single unique identifier matching CTDMS and Stock Blocking across the branch."*

| Field Label | Form `name` | Input Type | Required (`*`) | Max Length | Placeholder / Default | Dropdown Options / Entry Rules |
|---|---|---|---|---|---|---|
| **Order ID** | `booking_number` | `text` | Yes (`*`) | `200` | `e.g. ORD261001244` | Free text. Enforced unique (case/whitespace normalized) per branch on Save (`duplicate_order_id`). |
| **Date** | `booking_date` | `date` | Yes (`*`) | `200` | `—` | Native HTML date picker (`YYYY-MM-DD`). |
| **Enquiry No.** | `enquiry_number` | `text` | No | `200` | `e.g. ENQ-NT-261001` | Free text (external enquiry reference). |
| **Customer ID** | `customer_code` | `text` | No | `200` | `e.g. 73642` | Free text (CTDMS Customer Code). |
| **TL name** | `tl_name` | Combobox (`SearchSelect`, `allowCustom: true`) | No (highlighted if missing on lookup/edit) | `200` | `Search or select` | Dynamic suggestions from the last 120 active RLS-visible bookings (`suggestions.tl_name`), plus free-text custom entry. |
| **GST billing** | `gst_billing` | Combobox (`SearchSelect`, `allowCustom: false`) | No (highlighted if missing on lookup/edit) | `200` | `Not recorded` | Strictly constrained to:<br>- `""` → **Not recorded**<br>- `"yes"` → **Yes**<br>- `"no"` → **No** |
| **Registration** | `registration_type` | Combobox (`SearchSelect`, `allowCustom: false`) | No (highlighted if missing on lookup/edit) | `200` | `Not recorded` | Strictly constrained to:<br>- `""` → **Not recorded**<br>- `"permanent"` → **Permanent**<br>- `"temporary"` → **Temporary** |

---

## 2. Booking customer

> *"Auto-filled from CTDMS when linked by Order ID, or review before sending to TL."*

| Field Label | Form `name` | Input Type | Required (`*`) | Max Length | Placeholder | Entry Rules |
|---|---|---|---|---|---|---|
| **Customer name** | `customer_name` | `text` | Yes (`*`) | `200` | `—` | Full customer or company name. |
| **Mobile No.** | `mobile` | `tel` | No (highlighted if missing on lookup/edit) | `200` | `e.g. 9847013013` | Phone number text input. |
| **Email ID** | `email` | `email` | No | `200` | `e.g. customer@example.com` | Email input. |
| **Contact person** | `contact_person` | `text` | Yes (`*`) | `200` | `—` | Primary contact person name. |
| **PIN** | `pin` | `text` | Yes (`*`) | `200` | `—` | Postal PIN code (6-digit code expected for registration). |
| **Communication address** | `communication_address` | `textarea` (`rows=2`) | Yes (`*`) | `2000` | `—` | Full-width multi-line correspondence address. |

---

## 3. Vehicle preferences

> *"Model, suffix, and colour synced from booking order. Chassis / VIN attaches from Stock Blocking."*

All 4 fields use `SearchSelect` with **`allowCustom: true`** (meaning staff can search/pick from the preset Toyota Bharat lineup **or** type a custom variant/colour, plus previous RLS-visible booking values). **Suffix**, **Colour**, and **Interior colour** dynamically filter to the selected **Model** (or show the full combined list if no Model is selected yet).

| Field Label | Form `name` | Input Type | Required (`*`) | Max Length | Placeholder | Option Source |
|---|---|---|---|---|---|---|
| **Model** | `model` | Combobox (`SearchSelect`, `allowCustom: true`) | Yes (`*`) | `200` | `Search or select` | `toyotaModels` (13 models) + `suggestions.model` |
| **Suffix** | `suffix_1` | Combobox (`SearchSelect`, `allowCustom: true`) | Yes (`*`) | `200` | `Search or select` | `modelSuffixes[model]` (or all suffixes) + `suggestions.suffix_1` / `registration_suffix` |
| **Colour** | `colour_1` | Combobox (`SearchSelect`, `allowCustom: true`) | Yes (`*`) | `200` | `Search or select` | `modelColours[model]` (or all colours) + `suggestions.colour_1` |
| **Interior colour** | `interior_colour` | Combobox (`SearchSelect`, `allowCustom: true`) | No | `200` | `Search or select` | `modelInteriors[model]` (or all interiors) + `suggestions.interior_colour` |

### Complete Toyota Lineup Dropdown Matrix (`src/modules/bookings/options.ts`)

1. **Glanza**
   - **Suffixes (9)**: `E MT`, `S MT`, `S AMT`, `S E-CNG MT`, `G MT`, `G AMT`, `G E-CNG MT`, `V MT`, `V AMT`
   - **Colours (7)**: `Cafe White`, `Enticing Silver`, `Gaming Grey`, `Sportin Red`, `Insta Blue`, `Bluish Black`, `Digital Teal Green`
   - **Interiors (2)**: `Dual-Tone Black & Bordeaux`, `All-Black Cabin`

2. **Urban Cruiser Taisor**
   - **Suffixes (10)**: `E 1.2L MT`, `E 1.2L E-CNG MT`, `S 1.2L MT`, `S 1.2L AMT`, `S+ 1.2L MT`, `S+ 1.2L AMT`, `G 1.0L Turbo MT`, `G 1.0L Turbo AT`, `V 1.0L Turbo MT`, `V 1.0L Turbo AT`
   - **Colours (8)**: `Cafe White`, `Enticing Silver`, `Gaming Grey`, `Sportin Red`, `Lucent Orange`, `Cafe White / Black Roof (Dual-Tone)`, `Enticing Silver / Black Roof (Dual-Tone)`, `Sportin Red / Black Roof (Dual-Tone)`
   - **Interiors (1)**: `Dual-Tone Black & Bordeaux`

3. **Rumion**
   - **Suffixes (7)**: `S MT`, `S AT`, `S E-CNG MT`, `G MT`, `G AT`, `V MT`, `V AT`
   - **Colours (5)**: `Spunky Blue`, `Rustic Brown`, `Iconic Grey`, `Cafe White`, `Enticing Silver`
   - **Interiors (1)**: `Dual-Tone Beige & Dark Wood Finish`

4. **Urban Cruiser Hyryder**
   - **Suffixes (13)**: `E Neo Drive MT`, `S Neo Drive MT`, `S Neo Drive AT`, `S E-CNG MT`, `G Neo Drive MT`, `G Neo Drive AT`, `G E-CNG MT`, `V Neo Drive MT`, `V Neo Drive AT`, `V AWD AT`, `S Strong Hybrid e-CVT`, `G Strong Hybrid e-CVT`, `V Strong Hybrid e-CVT`
   - **Colours (11)**: `Cafe White`, `Enticing Silver`, `Gaming Grey`, `Sportin Red`, `Midnight Black`, `Cave Black`, `Speedy Blue`, `Cafe White / Midnight Black (Dual-Tone)`, `Sportin Red / Midnight Black (Dual-Tone)`, `Enticing Silver / Midnight Black (Dual-Tone)`, `Speedy Blue / Midnight Black (Dual-Tone)`
   - **Interiors (2)**: `Black & Brown Leatherette (Hybrid)`, `All-Black Cabin (Neo Drive)`

5. **Urban Cruiser Ebella**
   - **Suffixes (3)**: `E1 (49 kWh)`, `E2 (49 kWh)`, `E3 (61 kWh)`
   - **Colours (9)**: `Cafe White`, `Enticing Silver`, `Gaming Grey`, `Sportin Red`, `Bluish Black`, `Cafe White / Black Roof (Dual-Tone)`, `Sportin Red / Black Roof (Dual-Tone)`, `Land Breeze Green / Black Roof (Dual-Tone)`, `Enticing Silver / Black Roof (Dual-Tone)`
   - **Interiors (1)**: `Urban Tech Dual-Tone Black & Grey`

6. **Innova Crysta**
   - **Suffixes (7)**: `GX 7S MT`, `GX 8S MT`, `GX+ 7S MT`, `GX+ 8S MT`, `VX 7S MT`, `VX 8S MT`, `ZX 7S MT`
   - **Colours (5)**: `Super White`, `Platinum White Pearl`, `Silver Metallic`, `Avant-Garde Bronze Metallic`, `Attitude Black Mica`
   - **Interiors (3)**: `Camel Tan Leather`, `Ivory & Black Wood Finish`, `Black Fabric`

7. **Innova HyCross**
   - **Suffixes (12)**: `G 7S`, `G 8S`, `GX 7S`, `GX 8S`, `GX(O) 7S`, `GX(O) 8S`, `VX 7S Hybrid`, `VX 8S Hybrid`, `VX(O) 7S Hybrid`, `VX(O) 8S Hybrid`, `ZX 7S Hybrid`, `ZX(O) 7S Hybrid`
   - **Colours (7)**: `Super White`, `Platinum White Pearl`, `Silver Metallic`, `Avant Garde Bronze Metallic`, `Attitude Black Mica`, `Sparkling Black Pearl Crystal Shine`, `Blackish Ageha Glass Flake`
   - **Interiors (3)**: `Dark Chestnut Quilted Leather`, `Black & Chestnut Dual-Tone`, `All-Black Fabric`

8. **Hilux**
   - **Suffixes (3)**: `STD 4x4 MT`, `High 4x4 MT`, `High 4x4 AT`
   - **Colours (5)**: `Emotional Red`, `White Pearl Crystal Shine`, `Super White`, `Silver Metallic`, `Grey Metallic`
   - **Interiors (2)**: `All-Black Leather`, `All-Black Heavy Duty Fabric`

9. **Fortuner**
   - **Suffixes (7)**: `4x2 2.7L Petrol MT`, `4x2 2.7L Petrol AT`, `4x2 2.8L Diesel MT`, `4x2 2.8L Diesel AT`, `4x4 2.8L Diesel MT`, `4x4 2.8L Diesel AT`, `GR-S 4x4 AT`
   - **Colours (8)**: `Super White`, `Platinum White Pearl`, `Silver Metallic`, `Grey Metallic`, `Avant-Garde Bronze`, `Phantom Brown`, `Attitude Black`, `Sparkling Black Crystal Shine`
   - **Interiors (3)**: `Chamois Tan Leather`, `All-Black Leather`, `GR-S Black Suede & Red Stitch`

10. **Legender**
    - **Suffixes (2)**: `4x2 2.8L Diesel AT`, `4x4 2.8L Diesel AT`
    - **Colours (2)**: `Platinum White Pearl / Black Roof (Dual-Tone)`, `Attitude Black`
    - **Interiors (1)**: `Dual-Tone Black & Maroon Accent Leather`

11. **Camry**
    - **Suffixes (1)**: `2.5L Hybrid Elegance e-CVT`
    - **Colours (7)**: `Platinum White Pearl`, `Attitude Black Mica`, `Burning Black`, `Silver Metallic`, `Graphite Metallic`, `Phantom Brown`, `Red Mica Metallic`
    - **Interiors (2)**: `Fromage Ivory Leather`, `Black Perforated Leather`

12. **Vellfire**
    - **Suffixes (2)**: `Hi Executive Lounge`, `VIP Executive Lounge`
    - **Colours (3)**: `Platinum White Pearl`, `Precious Metal`, `Attitude Black Mica`
    - **Interiors (3)**: `Sunset Brown Leather`, `Flaxen Ivory Leather`, `Black Nappa Leather`

13. **Land Cruiser 300**
    - **Suffixes (2)**: `ZX 3.3L Diesel AT`, `GR Sport (GR-S) 3.3L Diesel AT`
    - **Colours (2)**: `Precious White Pearl`, `Attitude Black`
    - **Interiors (3)**: `Neutral Beige Leather`, `Black Leather`, `GR-S Black & Dark Red`

---

## 4. Hidden Fields & Submit Flow (`Save`)

- **Hidden Metadata Inputs**:
  - `operation` (idempotency UUID) and `membership` (active SO scope UUID).
  - `registration_same` (initially `"no"` on `/bookings/new`; `"yes"` if simulated).
  - Preserved empty hidden inputs for post-save sections (`purchase_mode`, `financier_name`, `nominee_name`, `nominee_relation`, `requested_discount`, `discount_items`, `existing_customer`, `likely_delivery_date`, `discount_notes`, and `registration_*` fields).
- **Primary Button — `Save`**:
  - Calls `saveBooking` → executes PostgreSQL `save_booking_draft` (creates `bookings` row in `draft` state, `booking_versions` rev `1`, and auto-claims any matching Stock Block event for `Order ID`).
  - Redirects to `/bookings/<id>?saved=1&as=so`, where **KYC Documents**, **Deal & discount** (auto-opened for entry), **Advance Payment (Send to Cashier)**, and **Preview OBF** become available.
