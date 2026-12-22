type PhotoRpcScope = { p_actor: string; p_session: string; p_family: string; p_kind: 'cover' | 'profile'; p_subject: string }

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      allowed_emails: {
        Row: {
          email: string
          created_at: string
          app_role: 'admin' | 'member'
        }
        Insert: {
          email: string
          created_at?: string
          app_role?: 'admin' | 'member'
        }
        Update: {
          email?: string
          created_at?: string
          app_role?: 'admin' | 'member'
        }
        Relationships: []
      }
      app_invites: {
        Row: {
          id: string
          code: string
          created_by: string | null
          used_by_email: string | null
          used_at: string | null
          expires_at: string
          created_at: string
        }
        Insert: {
          id?: string
          code: string
          created_by?: string | null
          used_by_email?: string | null
          used_at?: string | null
          expires_at: string
          created_at?: string
        }
        Update: {
          id?: string
          code?: string
          created_by?: string | null
          used_by_email?: string | null
          used_at?: string | null
          expires_at?: string
          created_at?: string
        }
        Relationships: []
      }
      user_preferences: {
        Row: {
          user_id: string
          holiday_countries: string[]
          app_theme: string
          show_lunar: boolean
          last_label_color: string | null
          notify_event_changes: boolean
          notify_daily_digest: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          holiday_countries?: string[]
          app_theme?: string
          show_lunar?: boolean
          last_label_color?: string | null
          notify_event_changes?: boolean
          notify_daily_digest?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          holiday_countries?: string[]
          app_theme?: string
          show_lunar?: boolean
          last_label_color?: string | null
          notify_event_changes?: boolean
          notify_daily_digest?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_calendar_preferences: {
        Row: {
          user_id: string
          calendar_id: string
          last_label_color: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          calendar_id: string
          last_label_color?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          calendar_id?: string
          last_label_color?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_calendar_preferences_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "calendars"
            referencedColumns: ["id"]
          },
        ]
      }
      event_reminders: {
        Row: {
          claim_token: string | null
          claimed_at: string | null
          eligible_from: string | null
          created_at: string
          event_id: string
          id: string
          remind_minutes_before: number
          sent_at: string | null
        }
        Insert: {
          claim_token?: string | null
          claimed_at?: string | null
          eligible_from?: string | null
          created_at?: string
          event_id: string
          id?: string
          remind_minutes_before: number
          sent_at?: string | null
        }
        Update: {
          claim_token?: string | null
          claimed_at?: string | null
          eligible_from?: string | null
          created_at?: string
          event_id?: string
          id?: string
          remind_minutes_before?: number
          sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "event_reminders_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_members: {
        Row: {
          calendar_id: string
          user_id: string
          role: 'owner' | 'member'
          created_at: string
        }
        Insert: {
          calendar_id: string
          user_id: string
          role?: 'owner' | 'member'
          created_at?: string
        }
        Update: {
          calendar_id?: string
          user_id?: string
          role?: 'owner' | 'member'
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_members_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "calendars"
            referencedColumns: ["id"]
          },
        ]
      }
      calendars: {
        Row: {
          id: string
          family_id: string
          created_by: string
          name: string
          color: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          family_id: string
          created_by: string
          name: string
          color?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          family_id?: string
          created_by?: string
          name?: string
          color?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendars_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      event_votes: {
        Row: {
          created_at: string
          event_id: string
          id: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          event_id: string
          id?: string
          status: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          event_id?: string
          id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_votes_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          calendar_id: string | null
          created_at: string
          created_by: string
          description: string | null
          end_at: string | null
          family_id: string
          id: string
          is_all_day: boolean
          is_cancelled: boolean
          label_color: string | null
          series_id: string | null
          series_occurrence_date: string | null
          start_at: string
          title: string
          updated_at: string
        }
        Insert: {
          calendar_id?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          end_at?: string | null
          family_id: string
          id?: string
          is_all_day?: boolean
          is_cancelled?: boolean
          label_color?: string | null
          series_id?: string | null
          series_occurrence_date?: string | null
          start_at: string
          title: string
          updated_at?: string
        }
        Update: {
          calendar_id?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          end_at?: string | null
          family_id?: string
          id?: string
          is_all_day?: boolean
          is_cancelled?: boolean
          label_color?: string | null
          series_id?: string | null
          series_occurrence_date?: string | null
          start_at?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "events_calendar_id_fkey"
            columns: ["calendar_id"]
            isOneToOne: false
            referencedRelation: "calendars"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_series_id_fkey"
            columns: ["series_id"]
            isOneToOne: false
            referencedRelation: "recurrence_series"
            referencedColumns: ["id"]
          },
        ]
      }
      recurrence_rules: {
        Row: {
          id: string
          freq: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'lunar_yearly'
          interval: number
          days_of_week: number[] | null
          day_of_month: number | null
          lunar_month: number | null
          lunar_day: number | null
          lunar_leap: boolean | null
          end_date: string | null
          created_at: string
        }
        Insert: {
          id?: string
          freq: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'lunar_yearly'
          interval?: number
          days_of_week?: number[] | null
          day_of_month?: number | null
          lunar_month?: number | null
          lunar_day?: number | null
          lunar_leap?: boolean | null
          end_date?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          freq?: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'lunar_yearly'
          interval?: number
          days_of_week?: number[] | null
          day_of_month?: number | null
          lunar_month?: number | null
          lunar_day?: number | null
          lunar_leap?: boolean | null
          end_date?: string | null
          created_at?: string
        }
        Relationships: []
      }
      recurrence_series: {
        Row: {
          id: string
          family_id: string
          calendar_id: string | null
          title: string
          description: string | null
          is_all_day: boolean
          start_time: string | null
          end_time: string | null
          reminder_minutes: number[]
          rule_id: string
          created_by: string
          deleted_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          family_id: string
          calendar_id?: string | null
          title: string
          description?: string | null
          is_all_day?: boolean
          start_time?: string | null
          end_time?: string | null
          reminder_minutes?: number[]
          rule_id: string
          created_by: string
          deleted_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          family_id?: string
          calendar_id?: string | null
          title?: string
          description?: string | null
          is_all_day?: boolean
          start_time?: string | null
          end_time?: string | null
          reminder_minutes?: number[]
          rule_id?: string
          created_by?: string
          deleted_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recurrence_series_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurrence_series_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "recurrence_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      families: {
        Row: {
          created_at: string
          id: string
          invite_code: string | null
          name: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      family_members: {
        Row: {
          created_at: string
          display_name: string
          family_id: string
          id: string
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          display_name: string
          family_id: string
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          created_at?: string
          display_name?: string
          family_id?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_members_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      memos: {
        Row: {
          content: string
          created_at: string
          created_by: string
          family_id: string
          id: string
          image_url: string | null
          title: string | null
          updated_at: string
        }
        Insert: {
          content?: string
          created_at?: string
          created_by: string
          family_id: string
          id?: string
          image_url?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          content?: string
          created_at?: string
          created_by?: string
          family_id?: string
          id?: string
          image_url?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "memos_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          id: string
          user_id: string | null
          endpoint: string
          p256dh: string
          auth: string
          created_at: string
          updated_at: string
          last_used_at: string | null
        }
        Insert: {
          id?: string
          user_id?: string | null
          endpoint: string
          p256dh: string
          auth: string
          created_at?: string
          updated_at?: string
          last_used_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string | null
          endpoint?: string
          p256dh?: string
          auth?: string
          created_at?: string
          updated_at?: string
          last_used_at?: string | null
        }
        Relationships: []
      }
      reminder_group_members: {
        Row: {
          created_at: string
          reminder_group_id: string
          role: 'owner' | 'member'
          user_id: string
        }
        Insert: {
          created_at?: string
          reminder_group_id: string
          role?: 'owner' | 'member'
          user_id: string
        }
        Update: {
          created_at?: string
          reminder_group_id?: string
          role?: 'owner' | 'member'
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminder_group_members_reminder_group_id_fkey"
            columns: ["reminder_group_id"]
            isOneToOne: false
            referencedRelation: "reminder_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      reminder_groups: {
        Row: {
          color: string
          created_at: string
          created_by: string | null
          family_id: string
          id: string
          name: string
          sort_order: number
          updated_at: string
        }
        Insert: {
          color?: string
          created_at?: string
          created_by?: string | null
          family_id: string
          id?: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          created_by?: string | null
          family_id?: string
          id?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminder_groups_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      reminder_items: {
        Row: {
          checked_at: string | null
          checked_by: string | null
          created_at: string
          created_by: string
          id: string
          is_checked: boolean
          list_id: string
          name: string
          sort_order: number
        }
        Insert: {
          checked_at?: string | null
          checked_by?: string | null
          created_at?: string
          created_by: string
          id?: string
          is_checked?: boolean
          list_id: string
          name: string
          sort_order?: number
        }
        Update: {
          checked_at?: string | null
          checked_by?: string | null
          created_at?: string
          created_by?: string
          id?: string
          is_checked?: boolean
          list_id?: string
          name?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "reminder_items_list_id_fkey"
            columns: ["list_id"]
            isOneToOne: false
            referencedRelation: "reminder_lists"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_digest_log: {
        Row: {
          user_id: string
          sent_date: string
          sent_at: string
        }
        Insert: {
          user_id: string
          sent_date: string
          sent_at?: string
        }
        Update: {
          user_id?: string
          sent_date?: string
          sent_at?: string
        }
        Relationships: []
      }
      reminder_lists: {
        Row: {
          created_at: string
          created_by: string
          family_id: string
          id: string
          name: string
          reminder_group_id: string | null
          sort_order: number
          type: string
        }
        Insert: {
          created_at?: string
          created_by: string
          family_id: string
          id?: string
          name: string
          reminder_group_id?: string | null
          sort_order?: number
          type?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          family_id?: string
          id?: string
          name?: string
          reminder_group_id?: string | null
          sort_order?: number
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminder_lists_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reminder_lists_reminder_group_family_fkey"
            columns: ["reminder_group_id", "family_id"]
            isOneToOne: false
            referencedRelation: "reminder_groups"
            referencedColumns: ["id", "family_id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      photo_v3_read: {
        Args: PhotoRpcScope
        Returns: Array<{ revision: string; file_id: string | null; editable: boolean; shared: boolean }>
      }
      photo_v3_confirm: {
        Args: PhotoRpcScope & { p_revision: string; p_file: string; p_editable: boolean; p_shared: boolean }
        Returns: boolean
      }
      photo_v3_first_edit: { Args: PhotoRpcScope; Returns: string | null }
      photo_v3_object_proof: {
        Args: { p_object: string; p_enrollment: string }
        Returns: Array<{ byte_count: number; content_sha256: string }>
      }
      photo_v3_storage_id: { Args: { p_bucket_created_at: string }; Returns: string | null }
      photo_v3_reserve: {
        Args: PhotoRpcScope & { p_expected: string | null; p_enrollment: string; p_bytes: number; p_digest: string }
        Returns: string
      }
      photo_v3_commit: {
        Args: PhotoRpcScope & { p_object: string; p_enrollment: string; p_observed_bytes: number; p_observed_digest: string }
        Returns: string
      }
      photo_v3_share: {
        Args: Omit<PhotoRpcScope, 'p_kind'> & { p_expected: string; p_share: boolean }
        Returns: string | null
      }
      photo_v3_retire: { Args: PhotoRpcScope & { p_expected: string }; Returns: string | null }
      photo_v3_cleanup_candidates: {
        Args: { p_limit?: number }
        Returns: Array<{ id: string; reserved_at: string; retired_at: string; storage_enrollment_id: string | null }>
      }
      photo_v3_mark_purged: { Args: { p_object: string }; Returns: boolean }
      get_following_event_rule_authorized: {
        Args: { p_actor_user_id: string; p_event_id: string; p_anchor_date: string }
        Returns: Json
      }
      family_invite_v2_contract: { Args: Record<PropertyKey, never>; Returns: string }
      family_invite_v2_capability: { Args: { p_actor: string }; Returns: Json }
      issue_family_invite_v2: { Args: { p_actor: string }; Returns: Json }
      list_family_invites_v2: { Args: { p_actor: string }; Returns: Json }
      revoke_family_invite_v2: { Args: { p_actor: string; p_invite_id: string }; Returns: boolean }
      accept_family_invite_v2: { Args: { p_actor: string; p_code: string; p_display_name: string | null }; Returns: string }
      get_app_access: {
        Args: { p_user_id: string }
        Returns: Json
      }
      get_active_push_subscription_ids: {
        Args: { p_subscription_ids: string[] }
        Returns: string[]
      }
      create_calendar_with_members_authorized: {
        Args: {
          p_actor_user_id: string
          p_family_id: string
          p_name: string
          p_color: string
          p_member_user_ids?: string[]
        }
        Returns: Database["public"]["Tables"]["calendars"]["Row"]
      }
      update_calendar_with_members_authorized: {
        Args: {
          p_actor_user_id: string
          p_calendar_id: string
          p_name: string
          p_color: string
          p_member_user_ids?: string[] | null
        }
        Returns: Database["public"]["Tables"]["calendars"]["Row"]
      }
      create_reminder_group_with_members_authorized: {
        Args: {
          p_actor_user_id: string
          p_family_id: string
          p_name: string
          p_color: string
          p_member_user_ids?: string[]
        }
        Returns: Database["public"]["Tables"]["reminder_groups"]["Row"]
      }
      update_reminder_group_with_members_authorized: {
        Args: {
          p_actor_user_id: string
          p_reminder_group_id: string
          p_name: string
          p_color: string
          p_member_user_ids?: string[] | null
        }
        Returns: Database["public"]["Tables"]["reminder_groups"]["Row"]
      }
      get_or_create_family: {
        Args: { p_user_id: string }
        Returns: string
      }
      get_my_family: {
        Args: { p_user_id: string }
        Returns: string | null
      }
      create_family_with_name: {
        Args: { p_user_id: string; p_name: string }
        Returns: string
      }
      consume_app_invite: {
        Args: { p_code: string; p_email: string }
        Returns: boolean
      }
      join_family_by_invite_code: {
        Args: {
          p_display_name?: string | null
          p_invite_code: string
          p_user_id: string
        }
        Returns: string
      }
      get_my_family_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_my_list_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_my_reminder_group_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_my_owned_reminder_group_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      is_family_member_of_reminder_group: {
        Args: {
          p_reminder_group_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      create_reminder_list_authorized: {
        Args: {
          p_actor_user_id: string
          p_family_id: string
          p_name: string
          p_type: string
          p_reminder_group_id?: string | null
        }
        Returns: Database["public"]["Tables"]["reminder_lists"]["Row"]
      }
      update_reminder_list_group_authorized: {
        Args: {
          p_actor_user_id: string
          p_list_id: string
          p_reminder_group_id?: string | null
        }
        Returns: Database["public"]["Tables"]["reminder_lists"]["Row"]
      }
      add_reminder_item_authorized: {
        Args: {
          p_actor_user_id: string
          p_list_id: string
          p_name: string
          p_after_item_id?: string | null
        }
        Returns: Database["public"]["Tables"]["reminder_items"]["Row"]
      }
      get_my_calendar_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      get_and_mark_due_reminders: {
        Args: Record<PropertyKey, never>
        Returns: {
          reminder_id: string
          event_title: string
          event_start: string
          is_all_day: boolean
          family_id: string
        }[]
      }
      claim_due_reminders: {
        Args: Record<PropertyKey, never>
        Returns: {
          reminder_id: string
          event_title: string
          event_start: string
          is_all_day: boolean
          family_id: string
          calendar_id: string | null
          claim_token: string
        }[]
      }
      acknowledge_reminders: {
        Args: { p_reminder_ids: string[]; p_claim_tokens?: string[] }
        Returns: number
      }
      cleanup_sent_event_reminders: {
        Args: {
          p_retention_days?: number
        }
        Returns: number
      }
      create_event_with_reminders: {
        Args: {
          p_family_id: string
          p_created_by: string
          p_calendar_id: string | null
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string | null
          p_is_all_day: boolean
          p_reminder_minutes: number[]
        }
        Returns: {
          id: string
          family_id: string
          created_by: string
          calendar_id: string | null
          title: string
          description: string | null
          start_at: string
          end_at: string | null
          is_all_day: boolean
          created_at: string
          updated_at: string
        }[]
      }
      update_event_with_reminders: {
        Args: {
          p_event_id: string
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string | null
          p_is_all_day: boolean
          p_calendar_id: string | null
          p_reminder_minutes: number[] | null
        }
        Returns: undefined
      }
      create_event_authorized: {
        Args: {
          p_actor_user_id: string
          p_calendar_id: string | null
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string | null
          p_is_all_day: boolean
          p_reminder_minutes: number[]
        }
        Returns: {
          id: string
          family_id: string
          created_by: string
          calendar_id: string | null
          title: string
          description: string | null
          start_at: string
          end_at: string | null
          is_all_day: boolean
          created_at: string
          updated_at: string
        }[]
      }
      update_event_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_title: string | null
          p_description: string | null
          p_has_description: boolean
          p_start_at: string | null
          p_end_at: string | null
          p_has_end_at: boolean
          p_is_all_day: boolean | null
          p_calendar_id: string | null
          p_has_calendar_id: boolean
          p_reminder_minutes: number[] | null
          p_use_reminder_offsets?: boolean
          p_label_color?: string | null
          p_has_label_color?: boolean
        }
        Returns: Json
      }
      delete_event_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
        }
        Returns: Json
      }
      create_recurring_series_authorized: {
        Args: {
          p_actor_user_id: string
          p_calendar_id: string | null
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string | null
          p_is_all_day: boolean
          p_reminder_minutes: number[]
          p_freq: string
          p_interval: number
          p_days_of_week: number[]
          p_day_of_month: number | null
          p_end_date: string | null
        }
        Returns: { series_id: string; event_count: number }[]
      }
      convert_event_to_recurring_series_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_calendar_id: string | null
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string
          p_local_start_date: string
          p_local_end_date: string
          p_is_all_day: boolean
          p_reminder_minutes: number[]
          p_use_reminder_offsets?: boolean
          p_freq: string
          p_interval: number
          p_days_of_week: number[]
          p_day_of_month: number | null
          p_end_date: string | null
          p_label_color: string | null
          p_today: string
        }
        Returns: Json
      }
      delete_series_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_scope: string
          p_anchor_occurrence_date: string | null
        }
        Returns: Json
      }
      split_recurring_series_following_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_anchor_occurrence_date: string
          p_local_start_date: string
          p_title: string | null
          p_description: string | null
          p_has_description: boolean
          p_start_at: string
          p_end_at: string | null
          p_has_end_at: boolean
          p_is_all_day: boolean | null
          p_calendar_id: string | null
          p_has_calendar_id: boolean
          p_reminder_minutes: number[] | null
          p_use_reminder_offsets?: boolean
          p_label_color?: string | null
          p_has_label_color?: boolean
          p_freq?: string | null
          p_interval?: number | null
          p_days_of_week?: number[] | null
          p_day_of_month?: number | null
          p_end_date?: string | null
          p_should_update_end_date?: boolean
        }
        Returns: Json
      }
      create_lunar_recurring_series_authorized: {
        Args: {
          p_actor_user_id: string
          p_calendar_id: string | null
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string | null
          p_is_all_day: boolean
          p_reminder_minutes: number[]
          p_lunar_month: number
          p_lunar_day: number
          p_lunar_leap: boolean
          p_end_date: string | null
          p_occurrence_dates: string[]
          p_label_color?: string | null
        }
        Returns: { series_id: string; event_count: number }[]
      }
      convert_lunar_event_to_recurring_series_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_calendar_id: string | null
          p_title: string
          p_description: string | null
          p_start_at: string
          p_end_at: string
          p_local_start_date: string
          p_local_end_date: string
          p_is_all_day: boolean
          p_reminder_minutes: number[]
          p_use_reminder_offsets?: boolean
          p_lunar_month: number
          p_lunar_day: number
          p_lunar_leap: boolean
          p_end_date: string | null
          p_occurrence_dates: string[]
          p_label_color: string | null
          p_today: string
        }
        Returns: Json
      }
      apply_following_event_edit_authorized: {
        Args: {
          actor: string; anchor: string; expected_series: string; expected_revision: string
          cutoff: string; first_day: string; wanted: Json; rule_patch: Json; lunar_dates: string[] | null
        }
        Returns: Json
      }
      split_lunar_recurring_series_following_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_anchor_occurrence_date: string
          p_local_start_date: string
          p_title: string | null
          p_description: string | null
          p_has_description: boolean
          p_start_at: string
          p_end_at: string | null
          p_has_end_at: boolean
          p_is_all_day: boolean | null
          p_calendar_id: string | null
          p_has_calendar_id: boolean
          p_reminder_minutes: number[] | null
          p_use_reminder_offsets?: boolean
          p_label_color?: string | null
          p_has_label_color?: boolean
          p_lunar_month: number
          p_lunar_day: number
          p_lunar_leap: boolean
          p_end_date?: string | null
          p_occurrence_dates: string[]
          p_should_update_end_date?: boolean
        }
        Returns: Json
      }
      update_series_authorized: {
        Args: {
          p_actor_user_id: string
          p_event_id: string
          p_scope: string
          p_anchor_occurrence_date: string | null
          p_title: string | null
          p_description: string | null
          p_has_description: boolean
          p_start_at: string | null
          p_end_at: string | null
          p_has_end_at: boolean
          p_start_time: string | null
          p_end_time: string | null
          p_is_all_day: boolean | null
          p_calendar_id: string | null
          p_has_calendar_id: boolean
          p_reminder_minutes: number[] | null
          p_use_reminder_offsets?: boolean
          p_label_color?: string | null
          p_has_label_color?: boolean
        }
        Returns: Json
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

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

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
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
