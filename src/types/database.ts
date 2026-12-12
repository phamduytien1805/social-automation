
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "ai_usage": {
                  Row: {
                    "action": string,"created_at": string,"id": string,"input_tokens": number | null,"model": string | null,"output_tokens": number | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"created_at"?: string,"id"?: string,"input_tokens"?: number | null,"model"?: string | null,"output_tokens"?: number | null,"user_id": string
                  }
                  Update: {
                    "action"?: string,"created_at"?: string,"id"?: string,"input_tokens"?: number | null,"model"?: string | null,"output_tokens"?: number | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"caption_snippets": {
                  Row: {
                    "body": string,"created_at": string,"id": string,"kind": string,"last_used_at": string | null,"name": string,"updated_at": string,"use_count": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"id"?: string,"kind": string,"last_used_at"?: string | null,"name": string,"updated_at"?: string,"use_count"?: number,"user_id"?: string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"last_used_at"?: string | null,"name"?: string,"updated_at"?: string,"use_count"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"meta_user_tokens": {
                  Row: {
                    "expires_at": string | null,"key_version": number,"token_enc": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "expires_at"?: string | null,"key_version"?: number,"token_enc": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "expires_at"?: string | null,"key_version"?: number,"token_enc"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"n8n_credentials": {
                  Row: {
                    "created_at": string,"id": string,"kind": string,"n8n_credential_id": string,"social_account_id": string | null,"token_fingerprint": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"n8n_credential_id": string,"social_account_id"?: string | null,"token_fingerprint"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"kind"?: string,"n8n_credential_id"?: string,"social_account_id"?: string | null,"token_fingerprint"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "n8n_credentials_social_account_id_fkey"
      columns: ["social_account_id"]
isOneToOne: true
      referencedRelation: "social_accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"n8n_workflow_secrets": {
                  Row: {
                    "callback_secret_enc": string,"callback_secret_hash": string,"created_at": string,"key_version": number,"updated_at": string,"user_id": string,"webhook_secret_enc": string
                  }
                  ComputedFields: never
                  Insert: {
                    "callback_secret_enc": string,"callback_secret_hash": string,"created_at"?: string,"key_version"?: number,"updated_at"?: string,"user_id": string,"webhook_secret_enc": string
                  }
                  Update: {
                    "callback_secret_enc"?: string,"callback_secret_hash"?: string,"created_at"?: string,"key_version"?: number,"updated_at"?: string,"user_id"?: string,"webhook_secret_enc"?: string
                  }
                  Relationships: [
                    
                  ]
                },"n8n_workflows": {
                  Row: {
                    "created_at": string,"id": string,"last_reconcile_error": string | null,"last_reconciled_at": string | null,"lock_expires_at": string | null,"lock_token": string | null,"n8n_workflow_id": string | null,"rendered_hash": string | null,"retired_credential_ids": (string)[],"template_version": number | null,"updated_at": string,"user_id": string,"webhook_path": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"last_reconcile_error"?: string | null,"last_reconciled_at"?: string | null,"lock_expires_at"?: string | null,"lock_token"?: string | null,"n8n_workflow_id"?: string | null,"rendered_hash"?: string | null,"retired_credential_ids"?: (string)[],"template_version"?: number | null,"updated_at"?: string,"user_id": string,"webhook_path"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"last_reconcile_error"?: string | null,"last_reconciled_at"?: string | null,"lock_expires_at"?: string | null,"lock_token"?: string | null,"n8n_workflow_id"?: string | null,"rendered_hash"?: string | null,"retired_credential_ids"?: (string)[],"template_version"?: number | null,"updated_at"?: string,"user_id"?: string,"webhook_path"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"notification_outbox": {
                  Row: {
                    "attempts": number,"created_at": string,"id": string,"kind": string,"last_error": string | null,"locked_until": string | null,"next_attempt_at": string,"payload": NonNullable<Json>,"sent_at": string | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"id"?: string,"kind": string,"last_error"?: string | null,"locked_until"?: string | null,"next_attempt_at"?: string,"payload"?: NonNullable<Json>,"sent_at"?: string | null,"status"?: string,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"id"?: string,"kind"?: string,"last_error"?: string | null,"locked_until"?: string | null,"next_attempt_at"?: string,"payload"?: NonNullable<Json>,"sent_at"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"post_media": {
                  Row: {
                    "created_at": string,"duration_ms": number | null,"height": number | null,"id": string,"media_type": string,"mime_type": string,"position": number,"post_id": string | null,"size_bytes": number | null,"storage_path": string,"user_id": string,"width": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"duration_ms"?: number | null,"height"?: number | null,"id"?: string,"media_type"?: string,"mime_type": string,"position"?: number,"post_id"?: string | null,"size_bytes"?: number | null,"storage_path": string,"user_id": string,"width"?: number | null
                  }
                  Update: {
                    "created_at"?: string,"duration_ms"?: number | null,"height"?: number | null,"id"?: string,"media_type"?: string,"mime_type"?: string,"position"?: number,"post_id"?: string | null,"size_bytes"?: number | null,"storage_path"?: string,"user_id"?: string,"width"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "post_media_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "posts"
      referencedColumns: ["id"]
    }
                  ]
                },"post_targets": {
                  Row: {
                    "attempt_count": number,"caption_override": string | null,"claimed_at": string | null,"created_at": string,"dispatch_id": string | null,"due_at": string | null,"id": string,"last_error": string | null,"platform": string,"platform_container_id": string | null,"platform_post_id": string | null,"platform_post_url": string | null,"post_id": string,"published_at": string | null,"social_account_id": string,"status": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_count"?: number,"caption_override"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"dispatch_id"?: string | null,"due_at"?: string | null,"id"?: string,"last_error"?: string | null,"platform": string,"platform_container_id"?: string | null,"platform_post_id"?: string | null,"platform_post_url"?: string | null,"post_id": string,"published_at"?: string | null,"social_account_id": string,"status"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "attempt_count"?: number,"caption_override"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"dispatch_id"?: string | null,"due_at"?: string | null,"id"?: string,"last_error"?: string | null,"platform"?: string,"platform_container_id"?: string | null,"platform_post_id"?: string | null,"platform_post_url"?: string | null,"post_id"?: string,"published_at"?: string | null,"social_account_id"?: string,"status"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "post_targets_post_id_fkey"
      columns: ["post_id"]
isOneToOne: false
      referencedRelation: "posts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "post_targets_social_account_id_fkey"
      columns: ["social_account_id"]
isOneToOne: false
      referencedRelation: "social_accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"posts": {
                  Row: {
                    "caption": string,"created_at": string,"hashtags": (string)[],"id": string,"location_id": string | null,"location_name": string | null,"published_at": string | null,"scheduled_at": string | null,"status": string,"timezone": string,"title": string | null,"updated_at": string,"user_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "caption"?: string,"created_at"?: string,"hashtags"?: (string)[],"id"?: string,"location_id"?: string | null,"location_name"?: string | null,"published_at"?: string | null,"scheduled_at"?: string | null,"status"?: string,"timezone"?: string,"title"?: string | null,"updated_at"?: string,"user_id": string,"version"?: number
                  }
                  Update: {
                    "caption"?: string,"created_at"?: string,"hashtags"?: (string)[],"id"?: string,"location_id"?: string | null,"location_name"?: string | null,"published_at"?: string | null,"scheduled_at"?: string | null,"status"?: string,"timezone"?: string,"title"?: string | null,"updated_at"?: string,"user_id"?: string,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "alerts_ack_at": string | null,"created_at": string,"email": string | null,"email_alerts": boolean,"full_name": string | null,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerts_ack_at"?: string | null,"created_at"?: string,"email"?: string | null,"email_alerts"?: boolean,"full_name"?: string | null,"id": string,"updated_at"?: string
                  }
                  Update: {
                    "alerts_ack_at"?: string | null,"created_at"?: string,"email"?: string | null,"email_alerts"?: boolean,"full_name"?: string | null,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"publish_attempts": {
                  Row: {
                    "created_at": string,"error": string | null,"finished_at": string | null,"id": string,"n8n_execution_id": string | null,"outcome": string | null,"started_at": string,"target_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"n8n_execution_id"?: string | null,"outcome"?: string | null,"started_at"?: string,"target_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"error"?: string | null,"finished_at"?: string | null,"id"?: string,"n8n_execution_id"?: string | null,"outcome"?: string | null,"started_at"?: string,"target_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "publish_attempts_target_id_fkey"
      columns: ["target_id"]
isOneToOne: false
      referencedRelation: "post_targets"
      referencedColumns: ["id"]
    }
                  ]
                },"social_account_secrets": {
                  Row: {
                    "access_token_enc": string,"created_at": string,"key_version": number,"refresh_token_enc": string | null,"social_account_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_token_enc": string,"created_at"?: string,"key_version"?: number,"refresh_token_enc"?: string | null,"social_account_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "access_token_enc"?: string,"created_at"?: string,"key_version"?: number,"refresh_token_enc"?: string | null,"social_account_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "social_account_secrets_social_account_id_fkey"
      columns: ["social_account_id"]
isOneToOne: true
      referencedRelation: "social_accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"social_accounts": {
                  Row: {
                    "created_at": string,"display_name": string | null,"id": string,"last_checked_at": string | null,"metadata": NonNullable<Json>,"platform": string,"platform_account_id": string,"status": string,"token_expires_at": string | null,"updated_at": string,"user_id": string,"username": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"id"?: string,"last_checked_at"?: string | null,"metadata"?: NonNullable<Json>,"platform": string,"platform_account_id": string,"status"?: string,"token_expires_at"?: string | null,"updated_at"?: string,"user_id": string,"username"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"id"?: string,"last_checked_at"?: string | null,"metadata"?: NonNullable<Json>,"platform"?: string,"platform_account_id"?: string,"status"?: string,"token_expires_at"?: string | null,"updated_at"?: string,"user_id"?: string,"username"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"social_connect_sessions": {
                  Row: {
                    "created_at": string,"expires_at": string,"id": string,"payload_encrypted": string,"provider": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at"?: string,"id"?: string,"payload_encrypted": string,"provider": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"id"?: string,"payload_encrypted"?: string,"provider"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"system_heartbeats": {
                  Row: {
                    "last_error": string | null,"last_error_at": string | null,"last_ok_at": string | null,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "last_error"?: string | null,"last_error_at"?: string | null,"last_ok_at"?: string | null,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "last_error"?: string | null,"last_error_at"?: string | null,"last_ok_at"?: string | null,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_config": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "acquire_n8n_reconcile_lock":
{ Args: { "p_ttl_seconds"?: number,"p_user_id": string }; Returns: string
                           },
"ai_usage_reserve":
{ Args: { "p_action": string,"p_limit": number,"p_user_id": string }; Returns: string
                           },
"allowlist_signup":
{ Args: { "event": Json }; Returns: Json
                           },
"cancel_scheduled_post":
{ Args: { "p_expected_version"?: number,"p_post_id": string,"p_user_id": string }; Returns: {
              "new_version": number,"result": string
            }[]
                           },
"cancel_target":
{ Args: { "p_target_id": string,"p_user_id": string }; Returns: boolean
                           },
"claim_dispatch":
{ Args: { "p_dispatch_id": string,"p_user_id": string }; Returns: {
              "attempt_count": number,"caption": string,"platform": string,"platform_account_id": string,"platform_container_id": string,"post_id": string,"social_account_id": string,"target_id": string
            }[]
                           },
"claim_due_targets":
{ Args: { "p_max_posts"?: number }; Returns: {
              "dispatch_id": string,"outcome": string,"post_id": string,"target_id": string,"user_id": string
            }[]
                           },
"claim_notification_batches":
{ Args: { "p_max_users"?: number }; Returns: {
              "attempts": number,"created_at": string,"id": string,"kind": string,"payload": Json,"user_id": string
            }[]
                           },
"delete_post":
{ Args: { "p_post_id": string,"p_user_id": string }; Returns: {
              "removed_paths": (string)[],"result": string
            }[]
                           },
"delete_user_data":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"finish_notifications":
{ Args: { "p_error"?: string,"p_ids": (string)[],"p_ok": boolean }; Returns: undefined
                           },
"list_orphan_media_objects":
{ Args: { "p_limit"?: number,"p_older_than"?: string }; Returns: {
              "name": string
            }[]
                           },
"mark_target_published":
{ Args: { "p_target_id": string,"p_url": string,"p_user_id": string }; Returns: boolean
                           },
"mark_target_published_from_check":
{ Args: { "p_target_id": string,"p_user_id": string }; Returns: boolean
                           },
"publish_draft":
{ Args: { "p_dispatch_id": string,"p_expected_version"?: number,"p_post_id": string,"p_user_id": string }; Returns: {
              "queued": number,"result": string
            }[]
                           },
"recompute_post_status":
{ Args: { "p_post_id": string }; Returns: string
                           },
"record_heartbeat":
{ Args: { "p_error"?: string,"p_name": string,"p_ok": boolean }; Returns: undefined
                           },
"reject_password_sessions":
{ Args: { "event": Json }; Returns: Json
                           },
"release_n8n_reconcile_lock":
{ Args: { "p_token": string,"p_user_id": string }; Returns: undefined
                           },
"retry_targets":
{ Args: { "p_dispatch_id": string,"p_include_unknown": boolean,"p_post_id": string,"p_target_ids": (string)[],"p_user_id": string }; Returns: {
              "target_id": string
            }[]
                           },
"save_draft":
{ Args: { "p_account_ids": (string)[],"p_caption": string,"p_expected_version": number,"p_media_id": string,"p_overrides": Json,"p_post_id": string,"p_user_id": string }; Returns: {
              "new_version": number,"removed_paths": (string)[],"result": string
            }[]
                           },
"save_post":
{ Args: { "p_account_ids": (string)[],"p_caption": string,"p_due_at"?: string,"p_expected_version": number,"p_media_id": string,"p_mode": string,"p_overrides": Json,"p_post_id": string,"p_timezone"?: string,"p_user_id": string }; Returns: {
              "new_version": number,"removed_paths": (string)[],"result": string
            }[]
                           } |
{ Args: { "p_account_ids": (string)[],"p_caption": string,"p_due_at"?: string,"p_expected_version": number,"p_location_id"?: string,"p_location_name"?: string,"p_media_ids": (string)[],"p_mode": string,"p_overrides": Json,"p_post_id": string,"p_timezone"?: string,"p_user_id": string }; Returns: {
              "new_version": number,"removed_paths": (string)[],"result": string
            }[]
                           },
"schedule_post":
{ Args: { "p_due_at": string,"p_expected_version": number,"p_post_id": string,"p_timezone"?: string,"p_user_id": string }; Returns: {
              "new_version": number,"result": string
            }[]
                           },
"set_post_media":
{ Args: { "p_media_ids": (string)[],"p_post_id": string,"p_user_id": string }; Returns: {
              "ok": boolean,"removed_paths": (string)[]
            }[]
                           },
"sweep_stuck_targets":
{ Args: { "p_older_than"?: string,"p_user_id": string }; Returns: {
              "post_id": string
            }[]
                           },
"trigger_cleanup":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"trigger_dispatch":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"unschedule_post":
{ Args: { "p_expected_version"?: number,"p_post_id": string,"p_user_id": string }; Returns: {
              "new_version": number,"result": string
            }[]
                           }
          }
          Enums: {
            [_ in never]: never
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
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
