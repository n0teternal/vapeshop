import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config.js";

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

const SUPABASE_READ_RETRY_DELAYS_MS = [250, 750] as const;

function isTransientNetworkError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String(error.message)
        : String(error);

  return /fetch failed|network|timeout|econnreset|eai_again|enotfound|socket hang up/i.test(message);
}

async function fetchSupabaseReadWithRetry(
  ...args: Parameters<typeof fetch>
): Promise<Response> {
  const [input, init] = args;
  const method = (
    init?.method ??
    (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")
  ).toUpperCase();

  // Retrying writes could duplicate an order or stock operation, so only reads retry.
  if (method !== "GET" && method !== "HEAD") return fetch(...args);

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetch(...args);
    } catch (error) {
      if (!isTransientNetworkError(error) || attempt === SUPABASE_READ_RETRY_DELAYS_MS.length) {
        throw error;
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, SUPABASE_READ_RETRY_DELAYS_MS[attempt] ?? 0);
      });
    }
  }
}

export type Database = {
  public: {
    Tables: {
      cities: {
        Row: { id: number; name: string; slug: string };
        Insert: { id?: number; name: string; slug: string };
        Update: { id?: number; name?: string; slug?: string };
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          title: string;
          description: string | null;
          category_slug: string;
          base_price: number;
          image_url: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          description?: string | null;
          category_slug?: string;
          base_price: number;
          image_url?: string | null;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          title?: string;
          description?: string | null;
          category_slug?: string;
          base_price?: number;
          image_url?: string | null;
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      inventory: {
        Row: {
          id: number;
          product_id: string;
          city_id: number;
          in_stock: boolean;
          stock_qty: number | null;
          price_override: number | null;
        };
        Insert: {
          id?: number;
          product_id: string;
          city_id: number;
          in_stock?: boolean;
          stock_qty?: number | null;
          price_override?: number | null;
        };
        Update: {
          id?: number;
          product_id?: string;
          city_id?: number;
          in_stock?: boolean;
          stock_qty?: number | null;
          price_override?: number | null;
        };
        Relationships: [];
      };
      staff_members: {
        Row: {
          id: number;
          name: string;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: number;
          name: string;
          is_active?: boolean;
          created_at?: string;
        };
        Update: {
          id?: number;
          name?: string;
          is_active?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      staff_inventory: {
        Row: {
          id: number;
          staff_id: number;
          city_id: number;
          product_id: string;
          stock_qty: number;
        };
        Insert: {
          id?: number;
          staff_id: number;
          city_id: number;
          product_id: string;
          stock_qty?: number;
        };
        Update: {
          id?: number;
          staff_id?: number;
          city_id?: number;
          product_id?: string;
          stock_qty?: number;
        };
        Relationships: [];
      };
      promo_products: {
        Row: {
          id: number;
          city_id: number;
          product_id: string;
          old_price: number;
          new_price: number;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: number;
          city_id: number;
          product_id: string;
          old_price: number;
          new_price: number;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: number;
          city_id?: number;
          product_id?: string;
          old_price?: number;
          new_price?: number;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      promotion_rules: {
        Row: {
          id: number;
          city_id: number | null;
          type: string;
          title: string;
          category_slug: string;
          brand: string | null;
          product_ids: string[] | null;
          starts_at: string | null;
          ends_at: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: number;
          city_id?: number | null;
          type: string;
          title: string;
          category_slug?: string;
          brand?: string | null;
          product_ids?: string[] | null;
          starts_at?: string | null;
          ends_at?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: number;
          city_id?: number | null;
          type?: string;
          title?: string;
          category_slug?: string;
          brand?: string | null;
          product_ids?: string[] | null;
          starts_at?: string | null;
          ends_at?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      promo_codes: {
        Row: {
          code: string;
          discount_amount: number;
          starts_at: string;
          ends_at: string;
          max_uses: number;
          used_count: number;
          is_active: boolean;
          requires_previous_order: boolean;
          category_slug: string | null;
          min_order_sum: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          code: string;
          discount_amount: number;
          starts_at: string;
          ends_at: string;
          max_uses: number;
          used_count?: number;
          is_active?: boolean;
          requires_previous_order?: boolean;
          category_slug?: string | null;
          min_order_sum?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          code?: string;
          discount_amount?: number;
          starts_at?: string;
          ends_at?: string;
          max_uses?: number;
          used_count?: number;
          is_active?: boolean;
          requires_previous_order?: boolean;
          category_slug?: string | null;
          min_order_sum?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      delivery_pricing_settings: {
        Row: {
          city_slug: string;
          base_fee_rub: number;
          rules: Json;
          peak_surcharge_rules: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          city_slug: string;
          base_fee_rub?: number;
          rules?: Json;
          peak_surcharge_rules?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          city_slug?: string;
          base_fee_rub?: number;
          rules?: Json;
          peak_surcharge_rules?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      customer_profiles: {
        Row: {
          tg_user_id: number;
          auth_user_id: string | null;
          phone: string | null;
          email: string | null;
          referral_code: string;
          referred_by_tg_user_id: number | null;
          referral_bound_at: string | null;
          tg_username: string | null;
          tg_first_name: string | null;
          total_spent: number;
          monthly_spent: number;
          bonus_points: number;
          current_cashback_level: number;
          last_order_date: string | null;
          loyalty_expires_at: string | null;
          loyalty_notice_45_sent_at: string | null;
          loyalty_notice_59_sent_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          tg_user_id: number;
          auth_user_id?: string | null;
          phone?: string | null;
          email?: string | null;
          referral_code: string;
          referred_by_tg_user_id?: number | null;
          referral_bound_at?: string | null;
          tg_username?: string | null;
          tg_first_name?: string | null;
          total_spent?: number;
          monthly_spent?: number;
          bonus_points?: number;
          current_cashback_level?: number;
          last_order_date?: string | null;
          loyalty_expires_at?: string | null;
          loyalty_notice_45_sent_at?: string | null;
          loyalty_notice_59_sent_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          tg_user_id?: number;
          auth_user_id?: string | null;
          phone?: string | null;
          email?: string | null;
          referral_code?: string;
          referred_by_tg_user_id?: number | null;
          referral_bound_at?: string | null;
          tg_username?: string | null;
          tg_first_name?: string | null;
          total_spent?: number;
          monthly_spent?: number;
          bonus_points?: number;
          current_cashback_level?: number;
          last_order_date?: string | null;
          loyalty_expires_at?: string | null;
          loyalty_notice_45_sent_at?: string | null;
          loyalty_notice_59_sent_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      referrals: {
        Row: {
          id: number;
          inviter_tg_user_id: number;
          invitee_tg_user_id: number;
          status: string;
          qualified_order_id: string | null;
          qualified_at: string | null;
          rewarded_at: string | null;
          inviter_reward_notified_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          inviter_tg_user_id: number;
          invitee_tg_user_id: number;
          status?: string;
          qualified_order_id?: string | null;
          qualified_at?: string | null;
          rewarded_at?: string | null;
          inviter_reward_notified_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: number;
          inviter_tg_user_id?: number;
          invitee_tg_user_id?: number;
          status?: string;
          qualified_order_id?: string | null;
          qualified_at?: string | null;
          rewarded_at?: string | null;
          inviter_reward_notified_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      coupons: {
        Row: {
          id: string;
          tg_user_id: number;
          kind: string;
          value: number;
          min_order_sum: number;
          max_discount: number | null;
          source: string;
          referral_id: number | null;
          campaign_key: string | null;
          is_used: boolean;
          used_order_id: string | null;
          expires_at: string | null;
          created_at: string;
          used_at: string | null;
        };
        Insert: {
          id?: string;
          tg_user_id: number;
          kind?: string;
          value?: number;
          min_order_sum?: number;
          max_discount?: number | null;
          source?: string;
          referral_id?: number | null;
          campaign_key?: string | null;
          is_used?: boolean;
          used_order_id?: string | null;
          expires_at?: string | null;
          created_at?: string;
          used_at?: string | null;
        };
        Update: {
          id?: string;
          tg_user_id?: number;
          kind?: string;
          value?: number;
          min_order_sum?: number;
          max_discount?: number | null;
          source?: string;
          referral_id?: number | null;
          campaign_key?: string | null;
          is_used?: boolean;
          used_order_id?: string | null;
          expires_at?: string | null;
          created_at?: string;
          used_at?: string | null;
        };
        Relationships: [];
      };
      customer_reactivation_campaigns: {
        Row: {
          id: number;
          tg_user_id: number;
          last_completed_order_at: string;
          coupon_id: string;
          expires_at: string;
          send_attempts: number;
          last_send_attempt_at: string | null;
          sent_at: string | null;
          cancelled_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          tg_user_id: number;
          last_completed_order_at: string;
          coupon_id: string;
          expires_at: string;
          send_attempts?: number;
          last_send_attempt_at?: string | null;
          sent_at?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: number;
          tg_user_id?: number;
          last_completed_order_at?: string;
          coupon_id?: string;
          expires_at?: string;
          send_attempts?: number;
          last_send_attempt_at?: string | null;
          sent_at?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      loyalty_transactions: {
        Row: {
          id: number;
          tg_user_id: number;
          delta_points: number;
          kind: string;
          referral_id: number | null;
          order_id: string | null;
          comment: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          tg_user_id: number;
          delta_points: number;
          kind: string;
          referral_id?: number | null;
          order_id?: string | null;
          comment?: string | null;
          created_at?: string;
        };
        Update: {
          id?: number;
          tg_user_id?: number;
          delta_points?: number;
          kind?: string;
          referral_id?: number | null;
          order_id?: string | null;
          comment?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      orders: {
        Row: {
          id: string;
          tg_user_id: number;
          tg_username: string | null;
          city_id: number | null;
          delivery_method: string;
          comment: string | null;
          status: string;
          total_price: number;
          notify_chat_id: number | null;
          notify_message_id: number | null;
          notify_sent_at: string | null;
          notify_targets: Json;
          seller_id: number | null;
          payment_method: string | null;
          coupon_id: string | null;
          coupon_discount_amount: number;
          total_before_discount: number | null;
          promotion_discount_amount: number;
          discount_amount: number;
          total_after_discount: number | null;
          edited_at: string | null;
          edit_session_expires_at: string | null;
          completed_at: string | null;
          client_request_id: string | null;
          client_request_completed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tg_user_id: number;
          tg_username?: string | null;
          city_id?: number | null;
          delivery_method: string;
          comment?: string | null;
          status?: string;
          total_price: number;
          notify_chat_id?: number | null;
          notify_message_id?: number | null;
          notify_sent_at?: string | null;
          notify_targets?: Json;
          seller_id?: number | null;
          payment_method?: string | null;
          coupon_id?: string | null;
          coupon_discount_amount?: number;
          total_before_discount?: number | null;
          promotion_discount_amount?: number;
          discount_amount?: number;
          total_after_discount?: number | null;
          edited_at?: string | null;
          edit_session_expires_at?: string | null;
          completed_at?: string | null;
          client_request_id?: string | null;
          client_request_completed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tg_user_id?: number;
          tg_username?: string | null;
          city_id?: number | null;
          delivery_method?: string;
          comment?: string | null;
          status?: string;
          total_price?: number;
          notify_chat_id?: number | null;
          notify_message_id?: number | null;
          notify_sent_at?: string | null;
          notify_targets?: Json;
          seller_id?: number | null;
          payment_method?: string | null;
          coupon_id?: string | null;
          coupon_discount_amount?: number;
          total_before_discount?: number | null;
          promotion_discount_amount?: number;
          discount_amount?: number;
          total_after_discount?: number | null;
          edited_at?: string | null;
          edit_session_expires_at?: string | null;
          completed_at?: string | null;
          client_request_id?: string | null;
          client_request_completed_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      product_analytics_events: {
        Row: {
          id: number;
          customer_id: number;
          city_slug: string | null;
          event_name: string;
          occurred_at: string;
        };
        Insert: {
          id?: number;
          customer_id: number;
          city_slug?: string | null;
          event_name: string;
          occurred_at?: string;
        };
        Update: {
          id?: number;
          customer_id?: number;
          city_slug?: string | null;
          event_name?: string;
          occurred_at?: string;
        };
        Relationships: [];
      };
      inventory_movements: {
        Row: {
          id: number;
          city_id: number;
          staff_id: number | null;
          product_id: string;
          kind: string;
          qty: number;
          related_product_id: string | null;
          order_id: string | null;
          note: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          city_id: number;
          staff_id?: number | null;
          product_id: string;
          kind: string;
          qty: number;
          related_product_id?: string | null;
          order_id?: string | null;
          note?: string | null;
          created_at?: string;
        };
        Update: {
          id?: number;
          city_id?: number;
          staff_id?: number | null;
          product_id?: string;
          kind?: string;
          qty?: number;
          related_product_id?: string | null;
          order_id?: string | null;
          note?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      order_items: {
        Row: {
          id: number;
          order_id: string;
          product_id: string | null;
          qty: number;
          unit_price: number;
        };
        Insert: {
          id?: number;
          order_id: string;
          product_id?: string | null;
          qty: number;
          unit_price: number;
        };
        Update: {
          id?: number;
          order_id?: string;
          product_id?: string | null;
          qty?: number;
          unit_price?: number;
        };
        Relationships: [];
      };
      order_inventory_reservations: {
        Row: {
          order_id: string;
          product_id: string;
          qty: number;
          created_at: string;
        };
        Insert: {
          order_id: string;
          product_id: string;
          qty: number;
          created_at?: string;
        };
        Update: {
          order_id?: string;
          product_id?: string;
          qty?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      moysklad_order_sync: {
        Row: {
          order_id: string;
          status: "pending" | "processing" | "synced" | "skipped" | "failed";
          attempts: number;
          next_attempt_at: string;
          processing_started_at: string | null;
          last_error: string | null;
          moysklad_order_id: string | null;
          moysklad_order_href: string | null;
          created_at: string;
          updated_at: string;
          synced_at: string | null;
        };
        Insert: {
          order_id: string;
          status?: "pending" | "processing" | "synced" | "skipped" | "failed";
          attempts?: number;
          next_attempt_at?: string;
          processing_started_at?: string | null;
          last_error?: string | null;
          moysklad_order_id?: string | null;
          moysklad_order_href?: string | null;
          created_at?: string;
          updated_at?: string;
          synced_at?: string | null;
        };
        Update: {
          order_id?: string;
          status?: "pending" | "processing" | "synced" | "skipped" | "failed";
          attempts?: number;
          next_attempt_at?: string;
          processing_started_at?: string | null;
          last_error?: string | null;
          moysklad_order_id?: string | null;
          moysklad_order_href?: string | null;
          created_at?: string;
          updated_at?: string;
          synced_at?: string | null;
        };
        Relationships: [];
      };
      admins: {
        Row: { tg_user_id: number; role: string };
        Insert: { tg_user_id: number; role?: string };
        Update: { tg_user_id?: number; role?: string };
        Relationships: [];
      };
      admin_change_versions: {
        Row: {
          id: string;
          kind: "products" | "images";
          city_slug: string | null;
          label: string;
          snapshot: Json;
          created_by_tg_user_id: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          kind: "products" | "images";
          city_slug?: string | null;
          label: string;
          snapshot: Json;
          created_by_tg_user_id: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          kind?: "products" | "images";
          city_slug?: string | null;
          label?: string;
          snapshot?: Json;
          created_by_tg_user_id?: number;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      loyalty_apply_points_transaction: {
        Args: {
          p_tg_user_id: number;
          p_delta_points: number;
          p_kind: string;
          p_order_id?: string | null;
          p_referral_id?: number | null;
          p_comment?: string | null;
          p_reset_expiry?: boolean;
        };
        Returns: Array<{ applied: boolean; bonus_points: number; loyalty_expires_at: string | null }>;
      };
      loyalty_set_order_points_spend: {
        Args: { p_tg_user_id: number; p_order_id: string; p_points_to_spend: number };
        Returns: Array<{ previous_points: number; points_to_spend: number; bonus_points: number }>;
      };
      loyalty_complete_order: {
        Args: { p_tg_user_id: number; p_order_id: string; p_cashback_base: number };
        Returns: Array<{
          applied: boolean;
          cashback_points: number;
          cashback_percent: number;
          total_spent: number;
          bonus_points: number;
          loyalty_expires_at: string | null;
        }>;
      };
      loyalty_expire_points: {
        Args: { p_tg_user_id: number };
        Returns: Array<{ expired_points: number; bonus_points: number }>;
      };
      complete_order_with_staff_sale: {
        Args: { p_order_id: string; p_staff_id: number; p_payment_method: string };
        Returns: boolean;
      };
      ensure_web_customer_profile: {
        Args: { p_auth_user_id: string; p_phone: string };
        Returns: Array<{ tg_user_id: number; phone: string | null }>;
      };
      ensure_web_customer_profile_by_email: {
        Args: { p_auth_user_id: string; p_email: string };
        Returns: Array<{ tg_user_id: number; email: string | null }>;
      };
      get_product_recommendation_signals: {
        Args: { p_city_slug: string; p_tg_user_id?: number | null };
        Returns: Array<{
          product_id: string;
          popularity_qty: number;
          personal_product_qty: number;
          personal_category_qty: number;
          personal_last_bought_at: string | null;
        }>;
      };
      cancel_order_and_restore_inventory: {
        Args: { p_order_id: string };
        Returns: boolean;
      };
      issue_stock_to_staff: {
        Args: {
          p_city_id: number;
          p_staff_id: number;
          p_product_id: string;
          p_qty: number;
          p_note?: string | null;
        };
        Returns: boolean;
      };
      claim_moysklad_order_sync: {
        Args: { p_limit?: number };
        Returns: Array<{ order_id: string; attempts: number }>;
      };
      reserve_promo_code_usage: {
        Args: { p_code: string };
        Returns: boolean;
      };
      release_promo_code_usage: {
        Args: { p_code: string };
        Returns: boolean;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let serviceClient: SupabaseClient<Database> | null = null;

export function createServiceSupabaseClient(): SupabaseClient<Database> {
  if (serviceClient) return serviceClient;
  serviceClient = createClient<Database>(config.supabase.url, config.supabase.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchSupabaseReadWithRetry },
  });
  return serviceClient;
}
