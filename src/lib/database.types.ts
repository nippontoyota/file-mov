export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "accessories_records": {
                  Row: {
                    "bill_date": string | null,"bill_document_id": string | null,"bill_number": string | null,"billed_at": string | null,"billed_by": string | null,"bo_forwarded_at": string | null,"bo_forwarded_by": string | null,"booking_id": string,"branch_id": string,"cost_amount": number | null,"created_at": string,"id": string,"items": NonNullable<Json>,"labour_amount": number | null,"margin_percentage": number | null,"margin_signed": boolean,"margin_signed_at": string | null,"margin_signed_by": string | null,"parts_amount": number | null,"payment_status": string,"profit_loss_amount": number | null,"so_collected_at": string | null,"so_collected_by": string | null,"status": string,"stock_status": string,"total_bill_amount": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bill_date"?: string | null,"bill_document_id"?: string | null,"bill_number"?: string | null,"billed_at"?: string | null,"billed_by"?: string | null,"bo_forwarded_at"?: string | null,"bo_forwarded_by"?: string | null,"booking_id": string,"branch_id": string,"cost_amount"?: number | null,"created_at"?: string,"id"?: string,"items"?: NonNullable<Json>,"labour_amount"?: number | null,"margin_percentage"?: number | null,"margin_signed"?: boolean,"margin_signed_at"?: string | null,"margin_signed_by"?: string | null,"parts_amount"?: number | null,"payment_status"?: string,"profit_loss_amount"?: number | null,"so_collected_at"?: string | null,"so_collected_by"?: string | null,"status"?: string,"stock_status"?: string,"total_bill_amount"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "bill_date"?: string | null,"bill_document_id"?: string | null,"bill_number"?: string | null,"billed_at"?: string | null,"billed_by"?: string | null,"bo_forwarded_at"?: string | null,"bo_forwarded_by"?: string | null,"booking_id"?: string,"branch_id"?: string,"cost_amount"?: number | null,"created_at"?: string,"id"?: string,"items"?: NonNullable<Json>,"labour_amount"?: number | null,"margin_percentage"?: number | null,"margin_signed"?: boolean,"margin_signed_at"?: string | null,"margin_signed_by"?: string | null,"parts_amount"?: number | null,"payment_status"?: string,"profit_loss_amount"?: number | null,"so_collected_at"?: string | null,"so_collected_by"?: string | null,"status"?: string,"stock_status"?: string,"total_bill_amount"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "accessories_records_bill_document_id_fkey"
      columns: ["bill_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accessories_records_billed_by_fkey"
      columns: ["billed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accessories_records_bo_forwarded_by_fkey"
      columns: ["bo_forwarded_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accessories_records_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accessories_records_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accessories_records_margin_signed_by_fkey"
      columns: ["margin_signed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accessories_records_so_collected_by_fkey"
      columns: ["so_collected_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"accounts_records": {
                  Row: {
                    "booking_id": string,"branch_id": string,"created_at": string,"ex_showroom_amount": number | null,"fastag_bank": string | null,"fastag_document_id": string | null,"fastag_handover_at": string | null,"fastag_handover_by": string | null,"fastag_handover_notes": string | null,"fastag_handover_status": string,"fastag_issued_at": string | null,"fastag_issued_by": string | null,"fastag_mobile": string | null,"fastag_portal_ref": string | null,"fastag_remarks": string | null,"fastag_security_deposit": number | null,"fastag_tag_id": string | null,"fastag_wallet_balance": number | null,"id": string,"invoice_date": string | null,"invoice_document_id": string | null,"invoice_number": string | null,"invoiced_at": string | null,"invoiced_by": string | null,"road_tax_amount": number | null,"road_tax_document_id": string | null,"road_tax_paid_date": string | null,"road_tax_payment_mode": string | null,"road_tax_receipt_no": string | null,"road_tax_recorded_at": string | null,"road_tax_recorded_by": string | null,"status": string,"tally_entry_date": string | null,"tally_narration": string | null,"tally_voucher_no": string | null,"tcs_amount": number | null,"total_invoice_amount": number | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"branch_id": string,"created_at"?: string,"ex_showroom_amount"?: number | null,"fastag_bank"?: string | null,"fastag_document_id"?: string | null,"fastag_handover_at"?: string | null,"fastag_handover_by"?: string | null,"fastag_handover_notes"?: string | null,"fastag_handover_status"?: string,"fastag_issued_at"?: string | null,"fastag_issued_by"?: string | null,"fastag_mobile"?: string | null,"fastag_portal_ref"?: string | null,"fastag_remarks"?: string | null,"fastag_security_deposit"?: number | null,"fastag_tag_id"?: string | null,"fastag_wallet_balance"?: number | null,"id"?: string,"invoice_date"?: string | null,"invoice_document_id"?: string | null,"invoice_number"?: string | null,"invoiced_at"?: string | null,"invoiced_by"?: string | null,"road_tax_amount"?: number | null,"road_tax_document_id"?: string | null,"road_tax_paid_date"?: string | null,"road_tax_payment_mode"?: string | null,"road_tax_receipt_no"?: string | null,"road_tax_recorded_at"?: string | null,"road_tax_recorded_by"?: string | null,"status"?: string,"tally_entry_date"?: string | null,"tally_narration"?: string | null,"tally_voucher_no"?: string | null,"tcs_amount"?: number | null,"total_invoice_amount"?: number | null,"updated_at"?: string
                  }
                  Update: {
                    "booking_id"?: string,"branch_id"?: string,"created_at"?: string,"ex_showroom_amount"?: number | null,"fastag_bank"?: string | null,"fastag_document_id"?: string | null,"fastag_handover_at"?: string | null,"fastag_handover_by"?: string | null,"fastag_handover_notes"?: string | null,"fastag_handover_status"?: string,"fastag_issued_at"?: string | null,"fastag_issued_by"?: string | null,"fastag_mobile"?: string | null,"fastag_portal_ref"?: string | null,"fastag_remarks"?: string | null,"fastag_security_deposit"?: number | null,"fastag_tag_id"?: string | null,"fastag_wallet_balance"?: number | null,"id"?: string,"invoice_date"?: string | null,"invoice_document_id"?: string | null,"invoice_number"?: string | null,"invoiced_at"?: string | null,"invoiced_by"?: string | null,"road_tax_amount"?: number | null,"road_tax_document_id"?: string | null,"road_tax_paid_date"?: string | null,"road_tax_payment_mode"?: string | null,"road_tax_receipt_no"?: string | null,"road_tax_recorded_at"?: string | null,"road_tax_recorded_by"?: string | null,"status"?: string,"tally_entry_date"?: string | null,"tally_narration"?: string | null,"tally_voucher_no"?: string | null,"tcs_amount"?: number | null,"total_invoice_amount"?: number | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "accounts_records_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_fastag_document_id_fkey"
      columns: ["fastag_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_fastag_handover_by_fkey"
      columns: ["fastag_handover_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_fastag_issued_by_fkey"
      columns: ["fastag_issued_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_invoice_document_id_fkey"
      columns: ["invoice_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_invoiced_by_fkey"
      columns: ["invoiced_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_road_tax_document_id_fkey"
      columns: ["road_tax_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "accounts_records_road_tax_recorded_by_fkey"
      columns: ["road_tax_recorded_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_events": {
                  Row: {
                    "action": string,"actor_id": string,"branch_id": string,"id": number,"occurred_at": string,"reason": string | null,"revision": number | null,"target_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id": string,"branch_id": string,"id"?: never,"occurred_at"?: string,"reason"?: string | null,"revision"?: number | null,"target_id": string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string,"branch_id"?: string,"id"?: never,"occurred_at"?: string,"reason"?: string | null,"revision"?: number | null,"target_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_events_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_events_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    }
                  ]
                },"bo_preparations": {
                  Row: {
                    "accessories_completed_at": string | null,"accessories_completed_by": string | null,"accessories_dispatched_at": string | null,"accessories_dispatched_by": string | null,"accessories_sent_to_accounts_at": string | null,"accessories_sent_to_accounts_by": string | null,"accessories_sent_to_accounts_by_name": string | null,"accounts_completed_at": string | null,"accounts_completed_by": string | null,"accounts_dispatched_at": string | null,"accounts_dispatched_by": string | null,"accounts_returned_at": string | null,"accounts_returned_by": string | null,"added_forms": (string)[] | null,"bo_stage1_finalised_at": string | null,"bo_stage1_finalised_by": string | null,"bo_stage1_finalised_by_name": string | null,"booking_id": string,"branch_id": string,"created_at": string,"disclaimer_signed": boolean,"documents_completed_at": string | null,"documents_completed_by": string | null,"form20_data": Json | null,"form20_signed": boolean,"forms_data": NonNullable<Json>,"hsrp_status": string,"insurance_completed_at": string | null,"insurance_completed_by": string | null,"insurance_dispatched_at": string | null,"insurance_dispatched_by": string | null,"pdi_completed_at": string | null,"pdi_completed_by": string | null,"pdi_dispatched_at": string | null,"pdi_dispatched_by": string | null,"pdi_inspector_name": string | null,"pdi_notes": string | null,"pdi_sent_to_accounts_at": string | null,"pdi_sent_to_accounts_by": string | null,"pdi_sent_to_accounts_by_name": string | null,"pdi_status": string,"rc_status": string,"reg_completed_at": string | null,"reg_completed_by": string | null,"reg_completion_mode": string | null,"road_tax_dispatched_at": string | null,"road_tax_dispatched_by": string | null,"rto_completed_at": string | null,"rto_completed_by": string | null,"rto_location": string | null,"rto_registration_date": string | null,"rto_registration_no": string | null,"temp_cert_document_id": string | null,"updated_at": string,"vahan_app_no": string | null,"vahan_docs_verified_at": string | null,"vahan_docs_verified_by": string | null,"vahan_entered_at": string | null,"vahan_entered_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accessories_completed_at"?: string | null,"accessories_completed_by"?: string | null,"accessories_dispatched_at"?: string | null,"accessories_dispatched_by"?: string | null,"accessories_sent_to_accounts_at"?: string | null,"accessories_sent_to_accounts_by"?: string | null,"accessories_sent_to_accounts_by_name"?: string | null,"accounts_completed_at"?: string | null,"accounts_completed_by"?: string | null,"accounts_dispatched_at"?: string | null,"accounts_dispatched_by"?: string | null,"accounts_returned_at"?: string | null,"accounts_returned_by"?: string | null,"added_forms"?: (string)[] | null,"bo_stage1_finalised_at"?: string | null,"bo_stage1_finalised_by"?: string | null,"bo_stage1_finalised_by_name"?: string | null,"booking_id": string,"branch_id": string,"created_at"?: string,"disclaimer_signed"?: boolean,"documents_completed_at"?: string | null,"documents_completed_by"?: string | null,"form20_data"?: Json | null,"form20_signed"?: boolean,"forms_data"?: NonNullable<Json>,"hsrp_status"?: string,"insurance_completed_at"?: string | null,"insurance_completed_by"?: string | null,"insurance_dispatched_at"?: string | null,"insurance_dispatched_by"?: string | null,"pdi_completed_at"?: string | null,"pdi_completed_by"?: string | null,"pdi_dispatched_at"?: string | null,"pdi_dispatched_by"?: string | null,"pdi_inspector_name"?: string | null,"pdi_notes"?: string | null,"pdi_sent_to_accounts_at"?: string | null,"pdi_sent_to_accounts_by"?: string | null,"pdi_sent_to_accounts_by_name"?: string | null,"pdi_status"?: string,"rc_status"?: string,"reg_completed_at"?: string | null,"reg_completed_by"?: string | null,"reg_completion_mode"?: string | null,"road_tax_dispatched_at"?: string | null,"road_tax_dispatched_by"?: string | null,"rto_completed_at"?: string | null,"rto_completed_by"?: string | null,"rto_location"?: string | null,"rto_registration_date"?: string | null,"rto_registration_no"?: string | null,"temp_cert_document_id"?: string | null,"updated_at"?: string,"vahan_app_no"?: string | null,"vahan_docs_verified_at"?: string | null,"vahan_docs_verified_by"?: string | null,"vahan_entered_at"?: string | null,"vahan_entered_by"?: string | null
                  }
                  Update: {
                    "accessories_completed_at"?: string | null,"accessories_completed_by"?: string | null,"accessories_dispatched_at"?: string | null,"accessories_dispatched_by"?: string | null,"accessories_sent_to_accounts_at"?: string | null,"accessories_sent_to_accounts_by"?: string | null,"accessories_sent_to_accounts_by_name"?: string | null,"accounts_completed_at"?: string | null,"accounts_completed_by"?: string | null,"accounts_dispatched_at"?: string | null,"accounts_dispatched_by"?: string | null,"accounts_returned_at"?: string | null,"accounts_returned_by"?: string | null,"added_forms"?: (string)[] | null,"bo_stage1_finalised_at"?: string | null,"bo_stage1_finalised_by"?: string | null,"bo_stage1_finalised_by_name"?: string | null,"booking_id"?: string,"branch_id"?: string,"created_at"?: string,"disclaimer_signed"?: boolean,"documents_completed_at"?: string | null,"documents_completed_by"?: string | null,"form20_data"?: Json | null,"form20_signed"?: boolean,"forms_data"?: NonNullable<Json>,"hsrp_status"?: string,"insurance_completed_at"?: string | null,"insurance_completed_by"?: string | null,"insurance_dispatched_at"?: string | null,"insurance_dispatched_by"?: string | null,"pdi_completed_at"?: string | null,"pdi_completed_by"?: string | null,"pdi_dispatched_at"?: string | null,"pdi_dispatched_by"?: string | null,"pdi_inspector_name"?: string | null,"pdi_notes"?: string | null,"pdi_sent_to_accounts_at"?: string | null,"pdi_sent_to_accounts_by"?: string | null,"pdi_sent_to_accounts_by_name"?: string | null,"pdi_status"?: string,"rc_status"?: string,"reg_completed_at"?: string | null,"reg_completed_by"?: string | null,"reg_completion_mode"?: string | null,"road_tax_dispatched_at"?: string | null,"road_tax_dispatched_by"?: string | null,"rto_completed_at"?: string | null,"rto_completed_by"?: string | null,"rto_location"?: string | null,"rto_registration_date"?: string | null,"rto_registration_no"?: string | null,"temp_cert_document_id"?: string | null,"updated_at"?: string,"vahan_app_no"?: string | null,"vahan_docs_verified_at"?: string | null,"vahan_docs_verified_by"?: string | null,"vahan_entered_at"?: string | null,"vahan_entered_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "bo_preparations_accessories_completed_by_fkey"
      columns: ["accessories_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_accessories_dispatched_by_fkey"
      columns: ["accessories_dispatched_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_accounts_completed_by_fkey"
      columns: ["accounts_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_accounts_dispatched_by_fkey"
      columns: ["accounts_dispatched_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_accounts_returned_by_fkey"
      columns: ["accounts_returned_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_bo_stage1_finalised_by_fkey"
      columns: ["bo_stage1_finalised_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_documents_completed_by_fkey"
      columns: ["documents_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_insurance_completed_by_fkey"
      columns: ["insurance_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_insurance_dispatched_by_fkey"
      columns: ["insurance_dispatched_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_pdi_completed_by_fkey"
      columns: ["pdi_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_pdi_dispatched_by_fkey"
      columns: ["pdi_dispatched_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_reg_completed_by_fkey"
      columns: ["reg_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_road_tax_dispatched_by_fkey"
      columns: ["road_tax_dispatched_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_rto_completed_by_fkey"
      columns: ["rto_completed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_temp_cert_document_id_fkey"
      columns: ["temp_cert_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_vahan_docs_verified_by_fkey"
      columns: ["vahan_docs_verified_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bo_preparations_vahan_entered_by_fkey"
      columns: ["vahan_entered_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_documents": {
                  Row: {
                    "booking_id": string,"byte_size": number,"filename": string,"finalized_at": string | null,"id": string,"kind": string,"mime_type": string,"owner_snapshot": NonNullable<Json>,"sha256": string,"status": string,"uploaded_at": string,"uploaded_by": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"byte_size": number,"filename": string,"finalized_at"?: string | null,"id"?: string,"kind": string,"mime_type": string,"owner_snapshot": NonNullable<Json>,"sha256": string,"status"?: string,"uploaded_at"?: string,"uploaded_by": string,"version": number
                  }
                  Update: {
                    "booking_id"?: string,"byte_size"?: number,"filename"?: string,"finalized_at"?: string | null,"id"?: string,"kind"?: string,"mime_type"?: string,"owner_snapshot"?: NonNullable<Json>,"sha256"?: string,"status"?: string,"uploaded_at"?: string,"uploaded_by"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_documents_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_documents_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_payments": {
                  Row: {
                    "amount": number,"booking_id": string,"branch_id": string,"created_at": string,"created_by": string,"finance_batch_ref": string | null,"finance_notes": string | null,"forwarded_by_name": string | null,"forwarded_to_accounts_at": string | null,"forwarded_to_accounts_by": string | null,"id": string,"payment_method": string,"payment_type": string,"proof_document_id": string | null,"receipt_document_id": string | null,"receipt_no": string | null,"reference_no": string,"status": string,"updated_at": string,"verified_at": string | null,"verified_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"booking_id": string,"branch_id": string,"created_at"?: string,"created_by": string,"finance_batch_ref"?: string | null,"finance_notes"?: string | null,"forwarded_by_name"?: string | null,"forwarded_to_accounts_at"?: string | null,"forwarded_to_accounts_by"?: string | null,"id"?: string,"payment_method": string,"payment_type"?: string,"proof_document_id"?: string | null,"receipt_document_id"?: string | null,"receipt_no"?: string | null,"reference_no": string,"status"?: string,"updated_at"?: string,"verified_at"?: string | null,"verified_by"?: string | null
                  }
                  Update: {
                    "amount"?: number,"booking_id"?: string,"branch_id"?: string,"created_at"?: string,"created_by"?: string,"finance_batch_ref"?: string | null,"finance_notes"?: string | null,"forwarded_by_name"?: string | null,"forwarded_to_accounts_at"?: string | null,"forwarded_to_accounts_by"?: string | null,"id"?: string,"payment_method"?: string,"payment_type"?: string,"proof_document_id"?: string | null,"receipt_document_id"?: string | null,"receipt_no"?: string | null,"reference_no"?: string,"status"?: string,"updated_at"?: string,"verified_at"?: string | null,"verified_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_payments_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_forwarded_to_accounts_by_fkey"
      columns: ["forwarded_to_accounts_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_proof_document_id_fkey"
      columns: ["proof_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_receipt_document_id_fkey"
      columns: ["receipt_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_payments_verified_by_fkey"
      columns: ["verified_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"booking_versions": {
                  Row: {
                    "actor_id": string,"actor_name": string,"booking_id": string,"data": NonNullable<Json>,"document_ids": (string)[],"form_version": number,"recorded_at": string,"revision": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"actor_name": string,"booking_id": string,"data": NonNullable<Json>,"document_ids"?: (string)[],"form_version"?: number,"recorded_at"?: string,"revision": number
                  }
                  Update: {
                    "actor_id"?: string,"actor_name"?: string,"booking_id"?: string,"data"?: NonNullable<Json>,"document_ids"?: (string)[],"form_version"?: number,"recorded_at"?: string,"revision"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "booking_versions_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "booking_versions_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    }
                  ]
                },"bookings": {
                  Row: {
                    "branch_id": string,"cashier_return_reason": string | null,"cashier_returned_at": string | null,"cashier_sent_at": string | null,"created_at": string,"customer_id": string | null,"data": NonNullable<Json>,"deleted_at": string | null,"deleted_by": string | null,"deleted_reason": string | null,"form_version": number,"id": string,"revision": number,"so_id": string,"so_name": string,"state": string,"team_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"cashier_return_reason"?: string | null,"cashier_returned_at"?: string | null,"cashier_sent_at"?: string | null,"created_at"?: string,"customer_id"?: string | null,"data": NonNullable<Json>,"deleted_at"?: string | null,"deleted_by"?: string | null,"deleted_reason"?: string | null,"form_version"?: number,"id"?: string,"revision"?: number,"so_id": string,"so_name": string,"state"?: string,"team_id": string,"updated_at"?: string
                  }
                  Update: {
                    "branch_id"?: string,"cashier_return_reason"?: string | null,"cashier_returned_at"?: string | null,"cashier_sent_at"?: string | null,"created_at"?: string,"customer_id"?: string | null,"data"?: NonNullable<Json>,"deleted_at"?: string | null,"deleted_by"?: string | null,"deleted_reason"?: string | null,"form_version"?: number,"id"?: string,"revision"?: number,"so_id"?: string,"so_name"?: string,"state"?: string,"team_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookings_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_customer_id_fkey"
      columns: ["customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["customer_id"]
    },{
      foreignKeyName: "bookings_deleted_by_fkey"
      columns: ["deleted_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_so_id_fkey"
      columns: ["so_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_team_id_branch_id_fkey"
      columns: ["team_id","branch_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","branch_id"]
    }
                  ]
                },"branches": {
                  Row: {
                    "id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"name": string
                  }
                  Update: {
                    "id"?: string,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"ctdms_orders": {
                  Row: {
                    "booking_date": string | null,"branch_id": string,"colour": string | null,"communication_address": string | null,"contact_person": string | null,"created_at": string,"customer_code": string | null,"customer_name": string | null,"email": string | null,"enquiry_number": string | null,"gst_billing": string | null,"id": string,"interior_colour": string | null,"mobile": string | null,"model": string | null,"norm_order_id": string | null,"order_id": string,"pin": string | null,"raw_payload": NonNullable<Json>,"registration_type": string | null,"so_name": string | null,"source": string,"suffix": string | null,"tl_name": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_date"?: string | null,"branch_id": string,"colour"?: string | null,"communication_address"?: string | null,"contact_person"?: string | null,"created_at"?: string,"customer_code"?: string | null,"customer_name"?: string | null,"email"?: string | null,"enquiry_number"?: string | null,"gst_billing"?: string | null,"id"?: string,"interior_colour"?: string | null,"mobile"?: string | null,"model"?: string | null,"norm_order_id"?: never,"order_id": string,"pin"?: string | null,"raw_payload"?: NonNullable<Json>,"registration_type"?: string | null,"so_name"?: string | null,"source"?: string,"suffix"?: string | null,"tl_name"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "booking_date"?: string | null,"branch_id"?: string,"colour"?: string | null,"communication_address"?: string | null,"contact_person"?: string | null,"created_at"?: string,"customer_code"?: string | null,"customer_name"?: string | null,"email"?: string | null,"enquiry_number"?: string | null,"gst_billing"?: string | null,"id"?: string,"interior_colour"?: string | null,"mobile"?: string | null,"model"?: string | null,"norm_order_id"?: never,"order_id"?: string,"pin"?: string | null,"raw_payload"?: NonNullable<Json>,"registration_type"?: string | null,"so_name"?: string | null,"source"?: string,"suffix"?: string | null,"tl_name"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ctdms_orders_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    }
                  ]
                },"customers": {
                  Row: {
                    "customer_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "customer_id": string
                  }
                  Update: {
                    "customer_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"delivery_schedule_alerts": {
                  Row: {
                    "booking_id": string,"branch_id": string,"change_reason": string | null,"changed_by": string,"changed_by_name": string,"created_at": string,"customer_name": string,"delivery_time": string | null,"id": string,"is_tomorrow": boolean,"new_date": string,"order_number": string,"previous_date": string | null,"target_roles": (string)[] ,"vehicle_label": string,"vin": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"branch_id": string,"change_reason"?: string | null,"changed_by": string,"changed_by_name": string,"created_at"?: string,"customer_name": string,"delivery_time"?: string | null,"id"?: string,"is_tomorrow"?: boolean,"new_date": string,"order_number": string,"previous_date"?: string | null,"target_roles"?: (string)[],"vehicle_label": string,"vin"?: string | null
                  }
                  Update: {
                    "booking_id"?: string,"branch_id"?: string,"change_reason"?: string | null,"changed_by"?: string,"changed_by_name"?: string,"created_at"?: string,"customer_name"?: string,"delivery_time"?: string | null,"id"?: string,"is_tomorrow"?: boolean,"new_date"?: string,"order_number"?: string,"previous_date"?: string | null,"target_roles"?: (string)[],"vehicle_label"?: string,"vin"?: string | null
                  }
                  Relationships: []
                },"delivery_schedule_alert_reads": {
                  Row: {
                    "acknowledged_at": string,"alert_id": string,"role_context": string,"staff_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string,"alert_id": string,"role_context"?: string,"staff_id": string
                  }
                  Update: {
                    "acknowledged_at"?: string,"alert_id"?: string,"role_context"?: string,"staff_id"?: string
                  }
                  Relationships: []
                },"department_whatsapp_notifications": {
                  Row: {
                    "alert_id": string | null,"booking_id": string,"branch_id": string,"created_at": string,"created_by": string | null,"delivery_date": string,"delivery_time": string | null,"error_message": string | null,"id": string,"message_preview": string,"placeholders": NonNullable<Json>,"provider": string,"provider_message_id": string | null,"recipient_name": string,"recipient_phone": string | null,"recipient_staff_id": string,"sent_at": string | null,"status": string,"target_role": string,"template_name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_id"?: string | null,"booking_id": string,"branch_id": string,"created_at"?: string,"created_by"?: string | null,"delivery_date": string,"delivery_time"?: string | null,"error_message"?: string | null,"id"?: string,"message_preview": string,"placeholders"?: NonNullable<Json>,"provider"?: string,"provider_message_id"?: string | null,"recipient_name": string,"recipient_phone"?: string | null,"recipient_staff_id": string,"sent_at"?: string | null,"status"?: string,"target_role": string,"template_name": string,"updated_at"?: string
                  }
                  Update: {
                    "alert_id"?: string | null,"booking_id"?: string,"branch_id"?: string,"created_at"?: string,"created_by"?: string | null,"delivery_date"?: string,"delivery_time"?: string | null,"error_message"?: string | null,"id"?: string,"message_preview"?: string,"placeholders"?: NonNullable<Json>,"provider"?: string,"provider_message_id"?: string | null,"recipient_name"?: string,"recipient_phone"?: string | null,"recipient_staff_id"?: string,"sent_at"?: string | null,"status"?: string,"target_role"?: string,"template_name"?: string,"updated_at"?: string
                  }
                  Relationships: []
                },"delivery_records": {
                  Row: {
                    "archive_location": string | null,"archive_physical_audit": NonNullable<Json>,"archived_at": string | null,"archived_by": string | null,"booking_id": string,"branch_id": string,"created_at": string,"delivered_at": string | null,"delivered_by": string | null,"delivery_document_id": string | null,"delivery_notes": string | null,"financial_closure_at": string | null,"financial_closure_by": string | null,"financial_closure_notes": string | null,"gate_pass_document_id": string | null,"gate_pass_issued_at": string | null,"gate_pass_issued_by": string | null,"gate_pass_no": string | null,"id": string,"keys_handed_over": boolean,"odometer_reading": number | null,"recipient_name": string | null,"recipient_relationship": string | null,"security_file_returned_at": string | null,"security_file_returned_by": string | null,"security_officer_name": string | null,"sm_gate_pass_approved_at": string | null,"sm_gate_pass_approved_by": string | null,"sm_gate_pass_approved_by_name": string | null,"sm_gate_pass_no": string | null,"sm_gate_pass_notes": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archive_location"?: string | null,"archive_physical_audit"?: NonNullable<Json>,"archived_at"?: string | null,"archived_by"?: string | null,"booking_id": string,"branch_id": string,"created_at"?: string,"delivered_at"?: string | null,"delivered_by"?: string | null,"delivery_document_id"?: string | null,"delivery_notes"?: string | null,"financial_closure_at"?: string | null,"financial_closure_by"?: string | null,"financial_closure_notes"?: string | null,"gate_pass_document_id"?: string | null,"gate_pass_issued_at"?: string | null,"gate_pass_issued_by"?: string | null,"gate_pass_no"?: string | null,"id"?: string,"keys_handed_over"?: boolean,"odometer_reading"?: number | null,"recipient_name"?: string | null,"recipient_relationship"?: string | null,"security_file_returned_at"?: string | null,"security_file_returned_by"?: string | null,"security_officer_name"?: string | null,"sm_gate_pass_approved_at"?: string | null,"sm_gate_pass_approved_by"?: string | null,"sm_gate_pass_approved_by_name"?: string | null,"sm_gate_pass_no"?: string | null,"sm_gate_pass_notes"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "archive_location"?: string | null,"archive_physical_audit"?: NonNullable<Json>,"archived_at"?: string | null,"archived_by"?: string | null,"booking_id"?: string,"branch_id"?: string,"created_at"?: string,"delivered_at"?: string | null,"delivered_by"?: string | null,"delivery_document_id"?: string | null,"delivery_notes"?: string | null,"financial_closure_at"?: string | null,"financial_closure_by"?: string | null,"financial_closure_notes"?: string | null,"gate_pass_document_id"?: string | null,"gate_pass_issued_at"?: string | null,"gate_pass_issued_by"?: string | null,"gate_pass_no"?: string | null,"id"?: string,"keys_handed_over"?: boolean,"odometer_reading"?: number | null,"recipient_name"?: string | null,"recipient_relationship"?: string | null,"security_file_returned_at"?: string | null,"security_file_returned_by"?: string | null,"security_officer_name"?: string | null,"sm_gate_pass_approved_at"?: string | null,"sm_gate_pass_approved_by"?: string | null,"sm_gate_pass_approved_by_name"?: string | null,"sm_gate_pass_no"?: string | null,"sm_gate_pass_notes"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_records_archived_by_fkey"
      columns: ["archived_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_delivered_by_fkey"
      columns: ["delivered_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_delivery_document_id_fkey"
      columns: ["delivery_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_financial_closure_by_fkey"
      columns: ["financial_closure_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_gate_pass_document_id_fkey"
      columns: ["gate_pass_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_gate_pass_issued_by_fkey"
      columns: ["gate_pass_issued_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_records_security_file_returned_by_fkey"
      columns: ["security_file_returned_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"finance_ledger_entries": {
                  Row: {
                    "acc_incentive": number,"admn_incentive": number,"booking_id": string,"branch_id": string,"cheque_responsibility_amt": number | null,"cheque_responsibility_date": string | null,"cheque_responsibility_no": string | null,"dealer_discount": number,"dsa_dma": string | null,"finance_balance": number,"finance_case_comments": string | null,"finance_commission": number,"finance_company": string | null,"finance_non_inhouse_reason": string | null,"finance_subvention": number,"finance_type": string | null,"finance_type_recorded_at": string | null,"finance_type_recorded_by": string | null,"finance_type_recorded_by_name": string | null,"incentive_accessories": number,"incentive_finance": number,"incentive_insurance": number,"incentive_so": number,"insurance_commission": number,"kmpl_interest": number,"month_closed_at": string | null,"month_closed_by": string | null,"month_closed_by_name": string | null,"month_closed_ym": string | null,"nett_profit": number,"other_expense": number,"other_income": number,"outer_finance_bank": string | null,"outer_finance_roi": number | null,"remarks": string | null,"tkm_non_target": number,"tkm_target": number,"updated_at": string,"updated_by": string | null,"updated_by_name": string | null,"veh_margin": number
                  }
                  ComputedFields: never
                  Insert: {
                    "acc_incentive"?: number,"admn_incentive"?: number,"booking_id": string,"branch_id": string,"cheque_responsibility_amt"?: number | null,"cheque_responsibility_date"?: string | null,"cheque_responsibility_no"?: string | null,"dealer_discount"?: number,"dsa_dma"?: string | null,"finance_balance"?: number,"finance_case_comments"?: string | null,"finance_commission"?: number,"finance_company"?: string | null,"finance_non_inhouse_reason"?: string | null,"finance_subvention"?: number,"finance_type"?: string | null,"finance_type_recorded_at"?: string | null,"finance_type_recorded_by"?: string | null,"finance_type_recorded_by_name"?: string | null,"incentive_accessories"?: number,"incentive_finance"?: number,"incentive_insurance"?: number,"incentive_so"?: number,"insurance_commission"?: number,"kmpl_interest"?: number,"month_closed_at"?: string | null,"month_closed_by"?: string | null,"month_closed_by_name"?: string | null,"month_closed_ym"?: string | null,"nett_profit"?: number,"other_expense"?: number,"other_income"?: number,"outer_finance_bank"?: string | null,"outer_finance_roi"?: number | null,"remarks"?: string | null,"tkm_non_target"?: number,"tkm_target"?: number,"updated_at"?: string,"updated_by"?: string | null,"updated_by_name"?: string | null,"veh_margin"?: number
                  }
                  Update: {
                    "acc_incentive"?: number,"admn_incentive"?: number,"booking_id"?: string,"branch_id"?: string,"cheque_responsibility_amt"?: number | null,"cheque_responsibility_date"?: string | null,"cheque_responsibility_no"?: string | null,"dealer_discount"?: number,"dsa_dma"?: string | null,"finance_balance"?: number,"finance_case_comments"?: string | null,"finance_commission"?: number,"finance_company"?: string | null,"finance_non_inhouse_reason"?: string | null,"finance_subvention"?: number,"finance_type"?: string | null,"finance_type_recorded_at"?: string | null,"finance_type_recorded_by"?: string | null,"finance_type_recorded_by_name"?: string | null,"incentive_accessories"?: number,"incentive_finance"?: number,"incentive_insurance"?: number,"incentive_so"?: number,"insurance_commission"?: number,"kmpl_interest"?: number,"month_closed_at"?: string | null,"month_closed_by"?: string | null,"month_closed_by_name"?: string | null,"month_closed_ym"?: string | null,"nett_profit"?: number,"other_expense"?: number,"other_income"?: number,"outer_finance_bank"?: string | null,"outer_finance_roi"?: number | null,"remarks"?: string | null,"tkm_non_target"?: number,"tkm_target"?: number,"updated_at"?: string,"updated_by"?: string | null,"updated_by_name"?: string | null,"veh_margin"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "finance_ledger_entries_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "finance_ledger_entries_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "finance_ledger_entries_finance_type_recorded_by_fkey"
      columns: ["finance_type_recorded_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "finance_ledger_entries_month_closed_by_fkey"
      columns: ["month_closed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "finance_ledger_entries_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"insurance_policies": {
                  Row: {
                    "add_ons": NonNullable<Json>,"booking_id": string,"branch_id": string,"company_name": string | null,"coverage_type": string,"created_at": string,"document_id": string | null,"external_notes": string | null,"external_reason": string | null,"hypothecation_bank": string | null,"id": string,"idv_amount": number | null,"insurance_channel": string,"issued_at": string | null,"issued_by": string | null,"margin_amount": number,"nominee_age": number | null,"nominee_name": string | null,"nominee_relation": string | null,"pa_cover": string | null,"policy_end_date": string | null,"policy_number": string | null,"policy_start_date": string | null,"policy_tenure_type": string,"policy_type": string,"premium_amount": number | null,"status": string,"tally_ref": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "add_ons"?: NonNullable<Json>,"booking_id": string,"branch_id": string,"company_name"?: string | null,"coverage_type"?: string,"created_at"?: string,"document_id"?: string | null,"external_notes"?: string | null,"external_reason"?: string | null,"hypothecation_bank"?: string | null,"id"?: string,"idv_amount"?: number | null,"insurance_channel"?: string,"issued_at"?: string | null,"issued_by"?: string | null,"margin_amount"?: number,"nominee_age"?: number | null,"nominee_name"?: string | null,"nominee_relation"?: string | null,"pa_cover"?: string | null,"policy_end_date"?: string | null,"policy_number"?: string | null,"policy_start_date"?: string | null,"policy_tenure_type"?: string,"policy_type"?: string,"premium_amount"?: number | null,"status"?: string,"tally_ref"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "add_ons"?: NonNullable<Json>,"booking_id"?: string,"branch_id"?: string,"company_name"?: string | null,"coverage_type"?: string,"created_at"?: string,"document_id"?: string | null,"external_notes"?: string | null,"external_reason"?: string | null,"hypothecation_bank"?: string | null,"id"?: string,"idv_amount"?: number | null,"insurance_channel"?: string,"issued_at"?: string | null,"issued_by"?: string | null,"margin_amount"?: number,"nominee_age"?: number | null,"nominee_name"?: string | null,"nominee_relation"?: string | null,"pa_cover"?: string | null,"policy_end_date"?: string | null,"policy_number"?: string | null,"policy_start_date"?: string | null,"policy_tenure_type"?: string,"policy_type"?: string,"premium_amount"?: number | null,"status"?: string,"tally_ref"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "insurance_policies_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "insurance_policies_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "insurance_policies_document_id_fkey"
      columns: ["document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "insurance_policies_issued_by_fkey"
      columns: ["issued_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"memberships": {
                  Row: {
                    "active": boolean,"branch_id": string,"id": string,"revision": number,"role": Database["public"]['Enums']["staff_role"],"staff_id": string,"team_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"branch_id": string,"id"?: string,"revision"?: number,"role": Database["public"]['Enums']["staff_role"],"staff_id": string,"team_id"?: string | null
                  }
                  Update: {
                    "active"?: boolean,"branch_id"?: string,"id"?: string,"revision"?: number,"role"?: Database["public"]['Enums']["staff_role"],"staff_id"?: string,"team_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "memberships_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memberships_staff_id_fkey"
      columns: ["staff_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "memberships_team_id_branch_id_fkey"
      columns: ["team_id","branch_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","branch_id"]
    }
                  ]
                },"month_end_closings": {
                  Row: {
                    "branch_id": string,"closed_at": string,"closed_booking_count": number,"closed_by": string,"closed_by_name": string,"cohort_basis": string,"id": string,"notes": string | null,"period_ym": string,"reopen_reason": string | null,"reopened_at": string | null,"reopened_by": string | null,"reopened_by_name": string | null,"status": string,"summary_snapshot": NonNullable<Json>,"total_collected_amount": number,"total_invoiced_amount": number,"total_nett_amount": number
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"closed_at"?: string,"closed_booking_count"?: number,"closed_by": string,"closed_by_name": string,"cohort_basis"?: string,"id"?: string,"notes"?: string | null,"period_ym": string,"reopen_reason"?: string | null,"reopened_at"?: string | null,"reopened_by"?: string | null,"reopened_by_name"?: string | null,"status"?: string,"summary_snapshot"?: NonNullable<Json>,"total_collected_amount"?: number,"total_invoiced_amount"?: number,"total_nett_amount"?: number
                  }
                  Update: {
                    "branch_id"?: string,"closed_at"?: string,"closed_booking_count"?: number,"closed_by"?: string,"closed_by_name"?: string,"cohort_basis"?: string,"id"?: string,"notes"?: string | null,"period_ym"?: string,"reopen_reason"?: string | null,"reopened_at"?: string | null,"reopened_by"?: string | null,"reopened_by_name"?: string | null,"status"?: string,"summary_snapshot"?: NonNullable<Json>,"total_collected_amount"?: number,"total_invoiced_amount"?: number,"total_nett_amount"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "month_end_closings_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "month_end_closings_closed_by_fkey"
      columns: ["closed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "month_end_closings_reopened_by_fkey"
      columns: ["reopened_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"sales_submissions": {
                  Row: {
                    "allocated_at": string | null,"allocated_by": string | null,"allocation_ref": string | null,"allocator_name": string | null,"approved_discount": number,"booking_id": string,"ctdms_invoice_no": string | null,"customer_intimated_at": string | null,"customer_intimated_by": string | null,"customer_intimation_notes": string | null,"discount_invoice_deduction": number,"discount_invoice_treatment": string,"discount_items": NonNullable<Json>,"discount_off_invoice": number,"discount_remarks": string | null,"discount_verified_at": string | null,"discount_verified_by": string | null,"discount_verifier_name": string | null,"engine_no": string | null,"file_revision": number,"finance_type": string | null,"outer_finance_bank": string | null,"proposed_discount": number,"received_at": string | null,"received_by": string | null,"receiver_name": string | null,"registration_edited_by_sm_at": string | null,"registration_edited_by_sm_by": string | null,"registration_edited_by_sm_name": string | null,"registration_sent_to_sm_at": string | null,"registration_sent_to_sm_by": string | null,"registration_sent_to_sm_by_name": string | null,"registration_sent_to_tl_at": string | null,"registration_sent_to_tl_by": string | null,"registration_sent_to_tl_by_name": string | null,"registration_stage1_data": Json | null,"registration_stage1_saved_at": string | null,"registration_stage1_saved_by": string | null,"registration_stage1_saved_by_name": string | null,"registration_stage2_data": Json | null,"registration_stage2_saved_at": string | null,"registration_stage2_saved_by": string | null,"registration_stage2_saved_by_name": string | null,"registration_tl_comments": string | null,"registration_tl_verified_at": string | null,"registration_tl_verified_by": string | null,"registration_tl_verifier_name": string | null,"requirements_version": number,"sender_name": string,"sent_at": string,"sent_by": string,"sm_approved_at": string | null,"sm_approved_by": string | null,"sm_approver_name": string | null,"sm_authority_tier": string | null,"sm_claim_notes": string | null,"sm_claim_proof_status": string,"sm_dealer_scheme_share": number,"sm_kitty_delta": number,"sm_matrix_id": string | null,"sm_nippon_share": number,"sm_subvention_share": number,"sm_threshold_limit": number,"sm_tkm_share": number,"stock_block_ref": string | null,"stock_block_source": string | null,"stock_block_unlocked_at": string | null,"stock_blocked_at": string | null,"tl_aadhaar_status": string | null,"tl_address_notes": string | null,"tl_address_status": string | null,"tl_approved_at": string | null,"tl_approved_by": string | null,"tl_approver_name": string | null,"tl_block_trigger_ref": string | null,"tl_block_triggered_at": string | null,"tl_block_triggered_by": string | null,"tl_checked_at": string | null,"tl_checked_by": string | null,"tl_confirmed_delivery_date": string | null,"tl_confirmed_delivery_time": string | null,"tl_correction_summary": string | null,"tl_details_verified_at": string | null,"tl_details_verified_by": string | null,"tl_pan_status": string | null,"tl_second_choice_colour": string | null,"tl_second_choice_model": string | null,"tl_second_choice_suffix": string | null,"tl_special_request": boolean,"tl_special_request_notes": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allocated_at"?: string | null,"allocated_by"?: string | null,"allocation_ref"?: string | null,"allocator_name"?: string | null,"approved_discount"?: number,"booking_id": string,"ctdms_invoice_no"?: string | null,"customer_intimated_at"?: string | null,"customer_intimated_by"?: string | null,"customer_intimation_notes"?: string | null,"discount_invoice_deduction"?: number,"discount_invoice_treatment"?: string,"discount_items"?: NonNullable<Json>,"discount_off_invoice"?: number,"discount_remarks"?: string | null,"discount_verified_at"?: string | null,"discount_verified_by"?: string | null,"discount_verifier_name"?: string | null,"engine_no"?: string | null,"file_revision": number,"finance_type"?: string | null,"outer_finance_bank"?: string | null,"proposed_discount"?: number,"received_at"?: string | null,"received_by"?: string | null,"receiver_name"?: string | null,"registration_edited_by_sm_at"?: string | null,"registration_edited_by_sm_by"?: string | null,"registration_edited_by_sm_name"?: string | null,"registration_sent_to_sm_at"?: string | null,"registration_sent_to_sm_by"?: string | null,"registration_sent_to_sm_by_name"?: string | null,"registration_sent_to_tl_at"?: string | null,"registration_sent_to_tl_by"?: string | null,"registration_sent_to_tl_by_name"?: string | null,"registration_stage1_data"?: Json | null,"registration_stage1_saved_at"?: string | null,"registration_stage1_saved_by"?: string | null,"registration_stage1_saved_by_name"?: string | null,"registration_stage2_data"?: Json | null,"registration_stage2_saved_at"?: string | null,"registration_stage2_saved_by"?: string | null,"registration_stage2_saved_by_name"?: string | null,"registration_tl_comments"?: string | null,"registration_tl_verified_at"?: string | null,"registration_tl_verified_by"?: string | null,"registration_tl_verifier_name"?: string | null,"requirements_version"?: number,"sender_name": string,"sent_at"?: string,"sent_by": string,"sm_approved_at"?: string | null,"sm_approved_by"?: string | null,"sm_approver_name"?: string | null,"sm_authority_tier"?: string | null,"sm_claim_notes"?: string | null,"sm_claim_proof_status"?: string,"sm_dealer_scheme_share"?: number,"sm_kitty_delta"?: number,"sm_matrix_id"?: string | null,"sm_nippon_share"?: number,"sm_subvention_share"?: number,"sm_threshold_limit"?: number,"sm_tkm_share"?: number,"stock_block_ref"?: string | null,"stock_block_source"?: string | null,"stock_block_unlocked_at"?: string | null,"stock_blocked_at"?: string | null,"tl_aadhaar_status"?: string | null,"tl_address_notes"?: string | null,"tl_address_status"?: string | null,"tl_approved_at"?: string | null,"tl_approved_by"?: string | null,"tl_approver_name"?: string | null,"tl_block_trigger_ref"?: string | null,"tl_block_triggered_at"?: string | null,"tl_block_triggered_by"?: string | null,"tl_checked_at"?: string | null,"tl_checked_by"?: string | null,"tl_confirmed_delivery_date"?: string | null,"tl_confirmed_delivery_time"?: string | null,"tl_correction_summary"?: string | null,"tl_details_verified_at"?: string | null,"tl_details_verified_by"?: string | null,"tl_pan_status"?: string | null,"tl_second_choice_colour"?: string | null,"tl_second_choice_model"?: string | null,"tl_second_choice_suffix"?: string | null,"tl_special_request"?: boolean,"tl_special_request_notes"?: string | null
                  }
                  Update: {
                    "allocated_at"?: string | null,"allocated_by"?: string | null,"allocation_ref"?: string | null,"allocator_name"?: string | null,"approved_discount"?: number,"booking_id"?: string,"ctdms_invoice_no"?: string | null,"customer_intimated_at"?: string | null,"customer_intimated_by"?: string | null,"customer_intimation_notes"?: string | null,"discount_invoice_deduction"?: number,"discount_invoice_treatment"?: string,"discount_items"?: NonNullable<Json>,"discount_off_invoice"?: number,"discount_remarks"?: string | null,"discount_verified_at"?: string | null,"discount_verified_by"?: string | null,"discount_verifier_name"?: string | null,"engine_no"?: string | null,"file_revision"?: number,"finance_type"?: string | null,"outer_finance_bank"?: string | null,"proposed_discount"?: number,"received_at"?: string | null,"received_by"?: string | null,"receiver_name"?: string | null,"registration_edited_by_sm_at"?: string | null,"registration_edited_by_sm_by"?: string | null,"registration_edited_by_sm_name"?: string | null,"registration_sent_to_sm_at"?: string | null,"registration_sent_to_sm_by"?: string | null,"registration_sent_to_sm_by_name"?: string | null,"registration_sent_to_tl_at"?: string | null,"registration_sent_to_tl_by"?: string | null,"registration_sent_to_tl_by_name"?: string | null,"registration_stage1_data"?: Json | null,"registration_stage1_saved_at"?: string | null,"registration_stage1_saved_by"?: string | null,"registration_stage1_saved_by_name"?: string | null,"registration_stage2_data"?: Json | null,"registration_stage2_saved_at"?: string | null,"registration_stage2_saved_by"?: string | null,"registration_stage2_saved_by_name"?: string | null,"registration_tl_comments"?: string | null,"registration_tl_verified_at"?: string | null,"registration_tl_verified_by"?: string | null,"registration_tl_verifier_name"?: string | null,"requirements_version"?: number,"sender_name"?: string,"sent_at"?: string,"sent_by"?: string,"sm_approved_at"?: string | null,"sm_approved_by"?: string | null,"sm_approver_name"?: string | null,"sm_authority_tier"?: string | null,"sm_claim_notes"?: string | null,"sm_claim_proof_status"?: string,"sm_dealer_scheme_share"?: number,"sm_kitty_delta"?: number,"sm_matrix_id"?: string | null,"sm_nippon_share"?: number,"sm_subvention_share"?: number,"sm_threshold_limit"?: number,"sm_tkm_share"?: number,"stock_block_ref"?: string | null,"stock_block_source"?: string | null,"stock_block_unlocked_at"?: string | null,"stock_blocked_at"?: string | null,"tl_aadhaar_status"?: string | null,"tl_address_notes"?: string | null,"tl_address_status"?: string | null,"tl_approved_at"?: string | null,"tl_approved_by"?: string | null,"tl_approver_name"?: string | null,"tl_block_trigger_ref"?: string | null,"tl_block_triggered_at"?: string | null,"tl_block_triggered_by"?: string | null,"tl_checked_at"?: string | null,"tl_checked_by"?: string | null,"tl_confirmed_delivery_date"?: string | null,"tl_confirmed_delivery_time"?: string | null,"tl_correction_summary"?: string | null,"tl_details_verified_at"?: string | null,"tl_details_verified_by"?: string | null,"tl_pan_status"?: string | null,"tl_second_choice_colour"?: string | null,"tl_second_choice_model"?: string | null,"tl_second_choice_suffix"?: string | null,"tl_special_request"?: boolean,"tl_special_request_notes"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sales_submissions_allocated_by_fkey"
      columns: ["allocated_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_booking_id_file_revision_fkey"
      columns: ["booking_id","file_revision"]
isOneToOne: false
      referencedRelation: "booking_versions"
      referencedColumns: ["booking_id","revision"]
    },{
      foreignKeyName: "sales_submissions_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_customer_intimated_by_fkey"
      columns: ["customer_intimated_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_discount_verified_by_fkey"
      columns: ["discount_verified_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_received_by_fkey"
      columns: ["received_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_registration_edited_by_sm_by_fkey"
      columns: ["registration_edited_by_sm_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_registration_sent_to_sm_by_fkey"
      columns: ["registration_sent_to_sm_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_registration_sent_to_tl_by_fkey"
      columns: ["registration_sent_to_tl_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_registration_stage1_saved_by_fkey"
      columns: ["registration_stage1_saved_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_registration_stage2_saved_by_fkey"
      columns: ["registration_stage2_saved_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_registration_tl_verified_by_fkey"
      columns: ["registration_tl_verified_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_sent_by_fkey"
      columns: ["sent_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_sm_approved_by_fkey"
      columns: ["sm_approved_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_sm_matrix_id_fkey"
      columns: ["sm_matrix_id"]
isOneToOne: false
      referencedRelation: "sm_monthly_scheme_matrices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_tl_approved_by_fkey"
      columns: ["tl_approved_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_tl_block_triggered_by_fkey"
      columns: ["tl_block_triggered_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_tl_checked_by_fkey"
      columns: ["tl_checked_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_submissions_tl_details_verified_by_fkey"
      columns: ["tl_details_verified_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"sm_kitty_ledger_entries": {
                  Row: {
                    "actor_id": string | null,"actor_name": string | null,"amount": number,"approved_discount": number,"booking_id": string | null,"branch_id": string,"created_at": string,"customer_name": string | null,"dealer_scheme_share": number,"entry_type": string,"id": string,"model": string | null,"month_ym": string,"notes": string | null,"order_number": string | null,"subvention_share": number,"suffix": string | null,"threshold_limit": number,"tkm_share": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"amount"?: number,"approved_discount"?: number,"booking_id"?: string | null,"branch_id": string,"created_at"?: string,"customer_name"?: string | null,"dealer_scheme_share"?: number,"entry_type": string,"id"?: string,"model"?: string | null,"month_ym": string,"notes"?: string | null,"order_number"?: string | null,"subvention_share"?: number,"suffix"?: string | null,"threshold_limit"?: number,"tkm_share"?: number
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"amount"?: number,"approved_discount"?: number,"booking_id"?: string | null,"branch_id"?: string,"created_at"?: string,"customer_name"?: string | null,"dealer_scheme_share"?: number,"entry_type"?: string,"id"?: string,"model"?: string | null,"month_ym"?: string,"notes"?: string | null,"order_number"?: string | null,"subvention_share"?: number,"suffix"?: string | null,"threshold_limit"?: number,"tkm_share"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sm_kitty_ledger_entries_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sm_kitty_ledger_entries_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sm_kitty_ledger_entries_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    }
                  ]
                },"sm_kitty_monthly_pools": {
                  Row: {
                    "branch_id": string,"carry_forward_enabled": boolean,"created_at": string,"month_ym": string,"notes": string | null,"opening_balance": number,"updated_at": string,"updated_by": string | null,"updated_by_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"carry_forward_enabled"?: boolean,"created_at"?: string,"month_ym": string,"notes"?: string | null,"opening_balance"?: number,"updated_at"?: string,"updated_by"?: string | null,"updated_by_name"?: string | null
                  }
                  Update: {
                    "branch_id"?: string,"carry_forward_enabled"?: boolean,"created_at"?: string,"month_ym"?: string,"notes"?: string | null,"opening_balance"?: number,"updated_at"?: string,"updated_by"?: string | null,"updated_by_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sm_kitty_monthly_pools_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sm_kitty_monthly_pools_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"sm_monthly_scheme_matrices": {
                  Row: {
                    "active": boolean,"branch_id": string,"created_at": string,"id": string,"kitty_allowance": number,"management_budget": number,"model": string,"month_ym": string,"notes": string | null,"scheme_rules": NonNullable<Json>,"sm_limit": number,"so_limit": number,"suffix": string,"tl_limit": number,"updated_at": string,"updated_by": string | null,"updated_by_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"branch_id": string,"created_at"?: string,"id"?: string,"kitty_allowance"?: number,"management_budget"?: number,"model": string,"month_ym": string,"notes"?: string | null,"scheme_rules"?: NonNullable<Json>,"sm_limit"?: number,"so_limit"?: number,"suffix"?: string,"tl_limit"?: number,"updated_at"?: string,"updated_by"?: string | null,"updated_by_name"?: string | null
                  }
                  Update: {
                    "active"?: boolean,"branch_id"?: string,"created_at"?: string,"id"?: string,"kitty_allowance"?: number,"management_budget"?: number,"model"?: string,"month_ym"?: string,"notes"?: string | null,"scheme_rules"?: NonNullable<Json>,"sm_limit"?: number,"so_limit"?: number,"suffix"?: string,"tl_limit"?: number,"updated_at"?: string,"updated_by"?: string | null,"updated_by_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sm_monthly_scheme_matrices_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sm_monthly_scheme_matrices_updated_by_fkey"
      columns: ["updated_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"so_whatsapp_notifications": {
                  Row: {
                    "booking_id": string,"branch_id": string,"created_at": string,"created_by": string | null,"error_message": string | null,"id": string,"message_preview": string,"placeholders": NonNullable<Json>,"provider": string,"provider_message_id": string | null,"recipient_phone": string | null,"sent_at": string | null,"so_id": string,"so_name": string,"stage": string,"status": string,"template_name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"branch_id": string,"created_at"?: string,"created_by"?: string | null,"error_message"?: string | null,"id"?: string,"message_preview": string,"placeholders"?: NonNullable<Json>,"provider"?: string,"provider_message_id"?: string | null,"recipient_phone"?: string | null,"sent_at"?: string | null,"so_id": string,"so_name": string,"stage": string,"status"?: string,"template_name": string,"updated_at"?: string
                  }
                  Update: {
                    "booking_id"?: string,"branch_id"?: string,"created_at"?: string,"created_by"?: string | null,"error_message"?: string | null,"id"?: string,"message_preview"?: string,"placeholders"?: NonNullable<Json>,"provider"?: string,"provider_message_id"?: string | null,"recipient_phone"?: string | null,"sent_at"?: string | null,"so_id"?: string,"so_name"?: string,"stage"?: string,"status"?: string,"template_name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "so_whatsapp_notifications_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "so_whatsapp_notifications_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "so_whatsapp_notifications_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "so_whatsapp_notifications_so_id_fkey"
      columns: ["so_id"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"staff": {
                  Row: {
                    "active": boolean,"display_name": string,"id": string,"whatsapp_number": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"display_name": string,"id": string,"whatsapp_number"?: string | null
                  }
                  Update: {
                    "active"?: boolean,"display_name"?: string,"id"?: string,"whatsapp_number"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"staff_invitations": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"branch_id": string,"created_at": string,"display_name": string,"email": string,"expires_at": string,"id": string,"invited_by": string,"role": Database["public"]['Enums']["staff_role"],"team_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"branch_id": string,"created_at"?: string,"display_name": string,"email": string,"expires_at"?: string,"id"?: string,"invited_by": string,"role": Database["public"]['Enums']["staff_role"],"team_id"?: string | null
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"branch_id"?: string,"created_at"?: string,"display_name"?: string,"email"?: string,"expires_at"?: string,"id"?: string,"invited_by"?: string,"role"?: Database["public"]['Enums']["staff_role"],"team_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "staff_invitations_accepted_by_fkey"
      columns: ["accepted_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_invitations_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_invitations_invited_by_fkey"
      columns: ["invited_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "staff_invitations_team_id_branch_id_fkey"
      columns: ["team_id","branch_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id","branch_id"]
    }
                  ]
                },"stock_block_events": {
                  Row: {
                    "block_ref": string | null,"blocked_at": string | null,"blocked_by_external": string | null,"booking_id": string | null,"branch_id": string,"colour": string | null,"created_at": string,"engine_no": string | null,"event_type": string,"external_event_id": string | null,"id": string,"match_status": string,"model": string | null,"order_id": string,"raw_payload": NonNullable<Json>,"resolved_at": string | null,"resolved_by": string | null,"suffix": string | null,"vin_chassis": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "block_ref"?: string | null,"blocked_at"?: string | null,"blocked_by_external"?: string | null,"booking_id"?: string | null,"branch_id": string,"colour"?: string | null,"created_at"?: string,"engine_no"?: string | null,"event_type"?: string,"external_event_id"?: string | null,"id"?: string,"match_status"?: string,"model"?: string | null,"order_id": string,"raw_payload"?: NonNullable<Json>,"resolved_at"?: string | null,"resolved_by"?: string | null,"suffix"?: string | null,"vin_chassis"?: string | null
                  }
                  Update: {
                    "block_ref"?: string | null,"blocked_at"?: string | null,"blocked_by_external"?: string | null,"booking_id"?: string | null,"branch_id"?: string,"colour"?: string | null,"created_at"?: string,"engine_no"?: string | null,"event_type"?: string,"external_event_id"?: string | null,"id"?: string,"match_status"?: string,"model"?: string | null,"order_id"?: string,"raw_payload"?: NonNullable<Json>,"resolved_at"?: string | null,"resolved_by"?: string | null,"suffix"?: string | null,"vin_chassis"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "stock_block_events_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_block_events_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stock_block_events_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    }
                  ]
                },"teams": {
                  Row: {
                    "branch_id": string,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id": string,"id"?: string,"name": string
                  }
                  Update: {
                    "branch_id"?: string,"id"?: string,"name"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "teams_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    }
                  ]
                },"vehicle_change_requests": {
                  Row: {
                    "booking_id": string,"branch_id": string,"created_at": string,"id": string,"new_colour": string,"new_interior": string,"new_model": string,"new_suffix": string,"prev_colour": string,"prev_interior": string,"prev_model": string,"prev_suffix": string,"proof_document_id": string,"reason": string,"requested_by": string,"requested_by_name": string,"review_notes": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"reviewed_by_name": string | null,"status": string,"team_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"branch_id": string,"created_at"?: string,"id"?: string,"new_colour": string,"new_interior"?: string,"new_model": string,"new_suffix": string,"prev_colour"?: string,"prev_interior"?: string,"prev_model"?: string,"prev_suffix"?: string,"proof_document_id": string,"reason"?: string,"requested_by": string,"requested_by_name": string,"review_notes"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"reviewed_by_name"?: string | null,"status"?: string,"team_id": string
                  }
                  Update: {
                    "booking_id"?: string,"branch_id"?: string,"created_at"?: string,"id"?: string,"new_colour"?: string,"new_interior"?: string,"new_model"?: string,"new_suffix"?: string,"prev_colour"?: string,"prev_interior"?: string,"prev_model"?: string,"prev_suffix"?: string,"proof_document_id"?: string,"reason"?: string,"requested_by"?: string,"requested_by_name"?: string,"review_notes"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"reviewed_by_name"?: string | null,"status"?: string,"team_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vehicle_change_requests_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicle_change_requests_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicle_change_requests_proof_document_id_fkey"
      columns: ["proof_document_id"]
isOneToOne: false
      referencedRelation: "booking_documents"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicle_change_requests_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicle_change_requests_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "staff"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicle_change_requests_team_id_fkey"
      columns: ["team_id"]
isOneToOne: false
      referencedRelation: "teams"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_staff_invitation":
{ Args: { "p_invitation": string }; Returns: string
                           },
"acknowledge_fastag_handover":
{ Args: { "p_booking": string,"p_notes"?: string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"allocate_vehicle_sm":
{ Args: { "p_allocation_ref": string,"p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"apply_sm_schemes_everywhere_month":
{ Args: { "p_branch": string,"p_month_ym": string,"p_overwrite_caps"?: boolean,"p_scheme_rules": Json,"p_source_model"?: string,"p_source_suffix"?: string }; Returns: Json
                           },
"acknowledge_delivery_schedule_alert":
{ Args: { "p_alert_id": string,"p_role_context"?: string }; Returns: string
                           },
"approve_booking_sm":
{ Args: { "p_allocation_ref": string,"p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"approve_booking_tl":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"approve_tl_unlock_stock_block":
{ Args: { "p_booking": string,"p_delivery_date"?: string,"p_operation": string,"p_revision": number,"p_second_colour"?: string,"p_second_model"?: string,"p_second_suffix"?: string,"p_special_request"?: boolean,"p_special_request_notes"?: string }; Returns: string
                           },
"bo_finalise_stage1":
{ Args: { "p_booking": string,"p_operation": string,"p_payload": Json,"p_revision": number }; Returns: string
                           },
"bulk_update_tl_from_excel":
{ Args: { "p_operation": string,"p_rows": Json }; Returns: Json
                           },
"bulk_upsert_sm_scheme_matrices":
{ Args: { "p_branch": string,"p_month_ym": string,"p_overwrite"?: boolean,"p_rows": Json }; Returns: Json
                           },
"close_finance_month":
{ Args: { "p_booking_ids"?: (string)[],"p_branch": string,"p_cohort_basis"?: string,"p_notes"?: string,"p_operation": string,"p_period_ym": string,"p_snapshot"?: Json }; Returns: string
                           },
"complete_accounts_clearance":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"complete_staff_account":
{ Args: { "p_invitation": string }; Returns: string
                           },
"complete_temp_registration":
{ Args: { "p_booking": string,"p_document_id": string,"p_operation": string,"p_revision": number,"p_temp_reg_no"?: string }; Returns: string
                           },
"copy_sm_scheme_matrix_month":
{ Args: { "p_branch": string,"p_from_month": string,"p_to_month": string }; Returns: number
                           },
"create_staff_invitation":
{ Args: { "p_branch": string,"p_email": string,"p_name": string,"p_operation": string,"p_role": Database["public"]['Enums']["staff_role"],"p_team"?: string }; Returns: string
                           },
"create_staff_team":
{ Args: { "p_branch": string,"p_name": string,"p_operation": string }; Returns: string
                           },
"decide_vehicle_change":
{ Args: { "p_decision": string,"p_notes"?: string,"p_operation": string,"p_request_id": string }; Returns: string
                           },
"delete_sm_scheme_matrix":
{ Args: { "p_matrix_id": string }; Returns: string
                           },
"dispatch_bo_department":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number,"p_target_dept": string }; Returns: string
                           },
"export_tl_pipeline_feed":
{ Args: { "p_branch": string,"p_team"?: string }; Returns: Json
                           },
"finalize_booking_document":
{ Args: { "p_attestation": string,"p_document": string,"p_revision": number }; Returns: string
                           },
"approve_sm_gate_pass":
{ Args: { "p_booking": string,"p_gate_pass_no"?: string,"p_notes"?: string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"forward_accessories_to_accounts":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"forward_receipts_to_accounts":
{ Args: { "p_batch_ref"?: string,"p_notes"?: string,"p_operation": string,"p_payment_ids": (string)[] }; Returns: number
                           },
"get_branch_discount_catalog":
{ Args: { "p_branch": string,"p_month_ym"?: string }; Returns: Json
                           },
"handover_to_bo_sm":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"ingest_ctdms_order_webhook":
{ Args: { "p_booking_date"?: string,"p_branch": string,"p_colour"?: string,"p_communication_address"?: string,"p_contact_person"?: string,"p_customer_code"?: string,"p_customer_name"?: string,"p_email"?: string,"p_enquiry_number"?: string,"p_gst_billing"?: string,"p_interior_colour"?: string,"p_mobile"?: string,"p_model"?: string,"p_order_id": string,"p_pin"?: string,"p_raw_payload"?: Json,"p_registration_type"?: string,"p_so_name"?: string,"p_suffix"?: string,"p_tl_name"?: string }; Returns: string
                           },
"ingest_stock_block_webhook":
{ Args: { "p_block_ref"?: string,"p_blocked_by"?: string,"p_branch": string,"p_colour"?: string,"p_engine_no"?: string,"p_event_type"?: string,"p_external_event_id"?: string,"p_model"?: string,"p_order_id": string,"p_raw_payload"?: Json,"p_suffix"?: string,"p_vin": string }; Returns: Json
                           },
"issue_cashier_receipt":
{ Args: { "p_amount": number,"p_booking": string,"p_method": string,"p_operation": string,"p_payment_type": string,"p_receipt_document"?: string,"p_receipt_no"?: string,"p_reference"?: string }; Returns: string
                           },
"issue_gate_pass":
{ Args: { "p_booking": string,"p_document_id"?: string,"p_gate_pass_no": string,"p_odometer": number,"p_officer_name": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"prepare_department_whatsapp_notifications":
{ Args: { "p_alert_id"?: string,"p_booking": string,"p_delivery_date"?: string,"p_delivery_time"?: string }; Returns: Json
                           },
"prepare_so_whatsapp_notification":
{ Args: { "p_allow_retry"?: boolean,"p_booking": string,"p_message_preview": string,"p_placeholders": Json,"p_stage": string,"p_template_name": string }; Returns: Json
                           },
"receive_sales_file":
{ Args: { "p_booking": string,"p_revision": number }; Returns: string
                           },
"record_accessories_bill":
{ Args: { "p_bill_date": string,"p_bill_number": string,"p_booking": string,"p_cost_amount"?: number,"p_document_id"?: string,"p_labour_amount": number,"p_operation": string,"p_parts_amount": number,"p_revision": number,"p_total_amount": number }; Returns: string
                           },
"record_accessories_work":
{ Args: { "p_booking": string,"p_items": Json,"p_operation": string,"p_revision": number,"p_stock_status": string }; Returns: string
                           },
"record_bo_pdi":
{ Args: { "p_booking": string,"p_inspector": string,"p_notes"?: string,"p_operation": string,"p_revision": number,"p_status": string }; Returns: string
                           },
"record_bo_vahan_and_statutory":
{ Args: { "p_booking": string,"p_disclaimer_signed"?: boolean,"p_form20_signed"?: boolean,"p_operation": string,"p_revision": number,"p_vahan_app_no"?: string }; Returns: string
                           },
"record_booking_payment":
{ Args: { "p_amount": number,"p_booking": string,"p_method": string,"p_operation": string,"p_payment_type"?: string,"p_proof_document"?: string,"p_reference"?: string }; Returns: string
                           },
"record_customer_intimation":
{ Args: { "p_booking": string,"p_notes": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"record_department_whatsapp_result":
{ Args: { "p_error_message"?: string,"p_message_preview": string,"p_notification_id": string,"p_placeholders": Json,"p_provider_message_id"?: string,"p_status": string,"p_template_name": string }; Returns: string
                           },
"record_document_download":
{ Args: { "p_document": string }; Returns: string
                           },
"record_external_insurance":
{ Args: { "p_booking": string,"p_company_name"?: string,"p_complete"?: boolean,"p_document_id"?: string,"p_notes"?: string,"p_operation": string,"p_policy_number"?: string,"p_reason": string,"p_revision": number }; Returns: string
                           },
"record_fastag_issuance":
{ Args: { "p_booking": string,"p_document_id"?: string,"p_fastag_bank": string,"p_fastag_mobile"?: string,"p_fastag_tag_id": string,"p_operation": string,"p_portal_ref"?: string,"p_remarks"?: string,"p_revision": number,"p_security_deposit"?: number,"p_wallet_balance"?: number }; Returns: string
                           },
"record_final_archive":
{ Args: { "p_booking": string,"p_location": string,"p_operation": string,"p_physical_audit"?: Json,"p_revision": number }; Returns: string
                           },
"record_finance_disbursement_receipt":
{ Args: { "p_amount": number,"p_booking": string,"p_forward_immediately"?: boolean,"p_method": string,"p_notes"?: string,"p_operation": string,"p_proof_document"?: string,"p_receipt_no"?: string,"p_reference": string }; Returns: string
                           },
"record_financial_closure":
{ Args: { "p_booking": string,"p_notes"?: string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"record_insurance_policy":
{ Args: { "p_add_ons"?: Json,"p_booking": string,"p_company_name"?: string,"p_complete"?: boolean,"p_coverage_type"?: string,"p_document_id"?: string,"p_end_date"?: string,"p_hypothecation_bank"?: string,"p_idv"?: number,"p_margin"?: number,"p_nominee_age"?: number,"p_nominee_name"?: string,"p_nominee_relation"?: string,"p_operation": string,"p_pa_cover"?: string,"p_policy_number": string,"p_policy_tenure_type"?: string,"p_policy_type"?: string,"p_premium"?: number,"p_revision": number,"p_start_date"?: string,"p_tally_ref"?: string }; Returns: string
                           },
"record_pdi_inspection":
{ Args: { "p_booking": string,"p_inspector": string,"p_likely_delivery_date"?: string,"p_notes": string,"p_operation": string,"p_revision": number,"p_status": string }; Returns: string
                           },
"record_road_tax_payment":
{ Args: { "p_amount": number,"p_booking": string,"p_document_id"?: string,"p_operation": string,"p_paid_date": string,"p_payment_mode": string,"p_receipt_no": string,"p_revision": number }; Returns: string
                           },
"record_rto_registration":
{ Args: { "p_booking": string,"p_hsrp_status"?: string,"p_location": string,"p_operation": string,"p_rc_status"?: string,"p_registration_date": string,"p_registration_no": string,"p_revision": number }; Returns: string
                           },
"record_so_whatsapp_result":
{ Args: { "p_error_message"?: string,"p_notification_id": string,"p_provider_message_id"?: string,"p_status": string }; Returns: string
                           },
"record_vehicle_delivery":
{ Args: { "p_booking": string,"p_document_id"?: string,"p_keys_handed_over"?: boolean,"p_notes"?: string,"p_operation": string,"p_recipient_name": string,"p_relationship"?: string,"p_revision": number }; Returns: string
                           },
"record_vehicle_invoice":
{ Args: { "p_booking": string,"p_document_id"?: string,"p_ex_showroom"?: number,"p_invoice_date"?: string,"p_invoice_number": string,"p_operation": string,"p_revision": number,"p_tally_entry_date"?: string,"p_tally_narration"?: string,"p_tally_voucher_no"?: string,"p_tcs"?: number,"p_total_amount"?: number }; Returns: string
                           },
"rematch_stock_block_event":
{ Args: { "p_booking": string,"p_event_id": string,"p_operation": string }; Returns: Json
                           },
"reopen_finance_month":
{ Args: { "p_branch": string,"p_operation": string,"p_period_ym": string,"p_reason": string }; Returns: string
                           },
"request_vehicle_change":
{ Args: { "p_booking": string,"p_new_colour": string,"p_new_interior"?: string,"p_new_model": string,"p_new_suffix": string,"p_operation": string,"p_proof_document"?: string,"p_reason"?: string }; Returns: string
                           },
"reserve_booking_document":
{ Args: { "p_booking": string,"p_filename": string,"p_kind": string,"p_mime": string,"p_operation": string,"p_revision": number,"p_sha256": string,"p_size": number }; Returns: string
                           },
"return_accounts_tally_fastag_to_bo":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"return_booking_cashier":
{ Args: { "p_booking": string,"p_operation": string,"p_reason": string,"p_revision": number }; Returns: string
                           },
"return_booking_sm":
{ Args: { "p_booking": string,"p_operation": string,"p_reason": string,"p_revision": number }; Returns: string
                           },
"return_booking_tl":
{ Args: { "p_booking": string,"p_operation": string,"p_reason": string,"p_revision": number }; Returns: string
                           },
"return_file_to_accounts":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"return_insurance_to_bo":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"save_bo_form_data":
{ Args: { "p_booking": string,"p_data": Json,"p_form_key": string }; Returns: string
                           },
"save_bo_form20_data":
{ Args: { "p_booking": string,"p_form20": Json }; Returns: string
                           },
"save_bo_vahan_application":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number,"p_vahan_app_no": string }; Returns: string
                           },
"save_booking_draft":
{ Args: { "p_booking"?: string,"p_confirmed": boolean,"p_data": Json,"p_membership": string,"p_operation": string,"p_revision"?: number }; Returns: string
                           },
"save_finance_deal_type":
{ Args: { "p_booking": string,"p_comments"?: string,"p_finance_type": string,"p_operation": string,"p_outer_bank"?: string,"p_outer_roi"?: number,"p_reason"?: string }; Returns: string
                           },
"save_finance_ledger_entry":
{ Args: { "p_booking": string,"p_payload": Json }; Returns: string
                           },
"save_insurance_reference_stage1":
{ Args: { "p_booking": string,"p_operation": string,"p_payload": Json }; Returns: string
                           },
"save_registration_stage1":
{ Args: { "p_booking": string,"p_operation": string,"p_payload": Json }; Returns: string
                           },
"save_registration_stage2":
{ Args: { "p_booking": string,"p_operation": string,"p_payload": Json }; Returns: string
                           },
"save_tl_counter_check":
{ Args: { "p_aadhaar_status"?: string,"p_address_notes"?: string,"p_address_status"?: string,"p_booking": string,"p_correction_summary"?: string,"p_data": Json,"p_operation": string,"p_pan_status"?: string,"p_revision": number }; Returns: string
                           },
"send_accessories_to_accounts":
{ Args: { "p_booking": string,"p_no_accessories"?: boolean,"p_operation": string,"p_revision": number }; Returns: string
                           },
"send_pdi_to_accounts":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"send_booking_to_cashier":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"send_booking_to_tl":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"send_registration_to_sm":
{ Args: { "p_booking": string,"p_operation": string }; Returns: string
                           },
"send_registration_to_tl":
{ Args: { "p_booking": string,"p_operation": string }; Returns: string
                           },
"set_bo_added_forms":
{ Args: { "p_booking": string,"p_forms": (string)[] }; Returns: (string)[]
                           },
"set_membership_active":
{ Args: { "p_active": boolean,"p_membership": string,"p_operation": string,"p_reason": string,"p_revision": number }; Returns: string
                           },
"sign_accessories_margin":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"soft_delete_booking":
{ Args: { "p_booking_id": string,"p_reason"?: string }; Returns: Json
                           },
"submit_accessories_to_bo":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"sync_stock_block_by_order":
{ Args: { "p_block_ref"?: string,"p_branch": string,"p_colour"?: string,"p_engine_no"?: string,"p_event_type"?: string,"p_external_event_id"?: string,"p_model"?: string,"p_operation": string,"p_order_id": string,"p_suffix"?: string,"p_vin": string }; Returns: Json
                           },
"trigger_stock_block_tl":
{ Args: { "p_booking": string,"p_operation": string,"p_trigger_ref"?: string }; Returns: Json
                           },
"update_sm_claim_proof_status":
{ Args: { "p_booking": string,"p_notes"?: string,"p_status": string }; Returns: string
                           },
"update_so_delivery_schedule":
{ Args: { "p_booking": string,"p_delivery_date": string,"p_delivery_time"?: string,"p_operation": string,"p_reason"?: string,"p_revision": number }; Returns: Json
                           },
"update_staff_whatsapp":
{ Args: { "p_operation": string,"p_staff_id": string,"p_whatsapp_number"?: string }; Returns: string
                           },
"upsert_ctdms_order":
{ Args: { "p_booking_date"?: string,"p_branch": string,"p_colour"?: string,"p_communication_address"?: string,"p_contact_person"?: string,"p_customer_code"?: string,"p_customer_name"?: string,"p_email"?: string,"p_enquiry_number"?: string,"p_gst_billing"?: string,"p_interior_colour"?: string,"p_mobile"?: string,"p_model"?: string,"p_order_id": string,"p_pin"?: string,"p_registration_type"?: string,"p_so_name"?: string,"p_suffix"?: string,"p_tl_name"?: string }; Returns: string
                           },
"upsert_sm_kitty_pool":
{ Args: { "p_branch": string,"p_carry_forward"?: boolean,"p_month_ym": string,"p_notes"?: string,"p_opening_balance"?: number }; Returns: string
                           },
"upsert_sm_scheme_matrix":
{ Args: { "p_branch": string,"p_kitty_allowance"?: number,"p_management_budget"?: number,"p_model": string,"p_month_ym": string,"p_notes"?: string,"p_scheme_rules"?: Json,"p_sm_limit"?: number,"p_so_limit"?: number,"p_suffix"?: string,"p_tl_limit"?: number }; Returns: string
                           },
"verify_bo_vahan_and_send_road_tax":
{ Args: { "p_booking": string,"p_operation": string,"p_revision": number }; Returns: string
                           },
"verify_booking_payment":
{ Args: { "p_operation": string,"p_payment_id": string,"p_proof_document"?: string,"p_receipt_no"?: string }; Returns: string
                           },
"verify_discount_sm":
{ Args: { "p_approved_discount"?: number,"p_authority_tier"?: string,"p_booking": string,"p_claim_proof_status"?: string,"p_dealer_scheme_share"?: number,"p_discount_items"?: Json,"p_existing_customer"?: boolean,"p_invoice_deduction"?: number,"p_invoice_treatment"?: string,"p_kitty_delta"?: number,"p_matrix_id"?: string,"p_nippon_share"?: number,"p_operation": string,"p_remarks"?: string,"p_revision": number,"p_subvention_share"?: number,"p_threshold_limit"?: number,"p_tkm_share"?: number }; Returns: string
                           },
"verify_public_gate_pass":
{ Args: { "p_booking_id": string }; Returns: Json
                           },
"verify_registration_tl":
{ Args: { "p_booking": string,"p_comments"?: string,"p_operation": string }; Returns: string
                           },
"verify_tl_details":
{ Args: { "p_aadhaar_status"?: string,"p_address_notes"?: string,"p_address_status"?: string,"p_booking": string,"p_correction_summary"?: string,"p_data": Json,"p_operation": string,"p_pan_status"?: string,"p_revision": number }; Returns: string
                           }
          }
          Enums: {
            "staff_role": "SO"|"TL"|"SM"|"BO"|"Insurance"|"Accounts"|"Cashier"|"Accessories"|"Security"|"Admin"|"Finance"|"PDI"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "staff_role": ["SO", "TL", "SM", "BO", "Insurance", "Accounts", "Cashier", "Accessories", "Security", "Admin", "Finance", "PDI"]
          }
        }
} as const
