// Vygenerováno příkazem `pnpm db:types` (Supabase gen types) – needitovat ručně.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1";
  };
  public: {
    Tables: {
      agent_runs: {
        Row: {
          agent: string;
          created_at: string;
          error: string | null;
          id: number;
          input_hash: string;
          iteration: number;
          job_id: number | null;
          latency_ms: number | null;
          model: string | null;
          output: Json | null;
          prompt_version: string | null;
          route: string | null;
          run_id: number | null;
          status: string;
          tokens_in: number | null;
          tokens_out: number | null;
        };
        ComputedFields: never;
        Insert: {
          agent: string;
          created_at?: string;
          error?: string | null;
          id?: never;
          input_hash: string;
          iteration?: number;
          job_id?: number | null;
          latency_ms?: number | null;
          model?: string | null;
          output?: Json | null;
          prompt_version?: string | null;
          route?: string | null;
          run_id?: number | null;
          status: string;
          tokens_in?: number | null;
          tokens_out?: number | null;
        };
        Update: {
          agent?: string;
          created_at?: string;
          error?: string | null;
          id?: never;
          input_hash?: string;
          iteration?: number;
          job_id?: number | null;
          latency_ms?: number | null;
          model?: string | null;
          output?: Json | null;
          prompt_version?: string | null;
          route?: string | null;
          run_id?: number | null;
          status?: string;
          tokens_in?: number | null;
          tokens_out?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "agent_runs_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "agent_runs_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "runs";
            referencedColumns: ["id"];
          },
        ];
      };
      analyses: {
        Row: {
          agent: string;
          attractiveness: string | null;
          category: string | null;
          confidence: number | null;
          cost_usd: number;
          created_at: string;
          effective_hourly_rate_czk: number | null;
          estimated_hours_likely: number | null;
          estimated_hours_max: number | null;
          estimated_hours_min: number | null;
          feasibility_score: number | null;
          id: number;
          job_id: number;
          latency_ms: number | null;
          missing_info: NonNullable<Json>;
          model: string;
          output: NonNullable<Json>;
          profile_version: number | null;
          prompt_version: string;
          reasoning: string | null;
          route: string | null;
          run_id: number | null;
          stage: string;
          tokens_in: number | null;
          tokens_out: number | null;
          verdict: string | null;
        };
        ComputedFields: never;
        Insert: {
          agent: string;
          attractiveness?: string | null;
          category?: string | null;
          confidence?: number | null;
          cost_usd?: number;
          created_at?: string;
          effective_hourly_rate_czk?: number | null;
          estimated_hours_likely?: number | null;
          estimated_hours_max?: number | null;
          estimated_hours_min?: number | null;
          feasibility_score?: number | null;
          id?: never;
          job_id: number;
          latency_ms?: number | null;
          missing_info?: NonNullable<Json>;
          model: string;
          output?: NonNullable<Json>;
          profile_version?: number | null;
          prompt_version: string;
          reasoning?: string | null;
          route?: string | null;
          run_id?: number | null;
          stage: string;
          tokens_in?: number | null;
          tokens_out?: number | null;
          verdict?: string | null;
        };
        Update: {
          agent?: string;
          attractiveness?: string | null;
          category?: string | null;
          confidence?: number | null;
          cost_usd?: number;
          created_at?: string;
          effective_hourly_rate_czk?: number | null;
          estimated_hours_likely?: number | null;
          estimated_hours_max?: number | null;
          estimated_hours_min?: number | null;
          feasibility_score?: number | null;
          id?: never;
          job_id?: number;
          latency_ms?: number | null;
          missing_info?: NonNullable<Json>;
          model?: string;
          output?: NonNullable<Json>;
          profile_version?: number | null;
          prompt_version?: string;
          reasoning?: string | null;
          route?: string | null;
          run_id?: number | null;
          stage?: string;
          tokens_in?: number | null;
          tokens_out?: number | null;
          verdict?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "analyses_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "analyses_profile_version_fkey";
            columns: ["profile_version"];
            isOneToOne: false;
            referencedRelation: "profile";
            referencedColumns: ["version"];
          },
          {
            foreignKeyName: "analyses_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "runs";
            referencedColumns: ["id"];
          },
        ];
      };
      app_owner: {
        Row: {
          created_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      business_audits: {
        Row: {
          ai_output: Json | null;
          analyzed_at: string | null;
          business_id: number;
          checks: NonNullable<Json>;
          created_at: string;
          excerpt: string | null;
          id: number;
          kind: string;
          model: string | null;
          opportunity_score: number | null;
          pagespeed: Json | null;
          prompt_version: string | null;
          route: string | null;
        };
        ComputedFields: never;
        Insert: {
          ai_output?: Json | null;
          analyzed_at?: string | null;
          business_id: number;
          checks?: NonNullable<Json>;
          created_at?: string;
          excerpt?: string | null;
          id?: never;
          kind: string;
          model?: string | null;
          opportunity_score?: number | null;
          pagespeed?: Json | null;
          prompt_version?: string | null;
          route?: string | null;
        };
        Update: {
          ai_output?: Json | null;
          analyzed_at?: string | null;
          business_id?: number;
          checks?: NonNullable<Json>;
          created_at?: string;
          excerpt?: string | null;
          id?: never;
          kind?: string;
          model?: string | null;
          opportunity_score?: number | null;
          pagespeed?: Json | null;
          prompt_version?: string | null;
          route?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "business_audits_business_id_fkey";
            columns: ["business_id"];
            isOneToOne: false;
            referencedRelation: "businesses";
            referencedColumns: ["id"];
          },
        ];
      };
      businesses: {
        Row: {
          address: string | null;
          category: string;
          created_at: string;
          district: string | null;
          email: string | null;
          google_place_id: string | null;
          id: number;
          is_chain: boolean;
          lat: number | null;
          lon: number | null;
          municipality: string | null;
          name: string;
          opportunity_score: number | null;
          top_finding: string | null;
          last_audit_at: string | null;
          next_audit_at: string | null;
          notes: string | null;
          osm_id: number | null;
          osm_type: string | null;
          phone: string | null;
          region_code: string;
          socials: NonNullable<Json>;
          status: string;
          updated_at: string;
          website: string | null;
          website_source: string | null;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          category: string;
          created_at?: string;
          district?: string | null;
          email?: string | null;
          google_place_id?: string | null;
          id?: never;
          is_chain?: boolean;
          lat?: number | null;
          lon?: number | null;
          municipality?: string | null;
          name: string;
          opportunity_score?: number | null;
          top_finding?: string | null;
          last_audit_at?: string | null;
          next_audit_at?: string | null;
          notes?: string | null;
          osm_id?: number | null;
          osm_type?: string | null;
          phone?: string | null;
          region_code: string;
          socials?: NonNullable<Json>;
          status?: string;
          updated_at?: string;
          website?: string | null;
          website_source?: string | null;
        };
        Update: {
          address?: string | null;
          category?: string;
          created_at?: string;
          district?: string | null;
          email?: string | null;
          google_place_id?: string | null;
          id?: never;
          is_chain?: boolean;
          lat?: number | null;
          lon?: number | null;
          municipality?: string | null;
          name?: string;
          opportunity_score?: number | null;
          top_finding?: string | null;
          last_audit_at?: string | null;
          next_audit_at?: string | null;
          notes?: string | null;
          osm_id?: number | null;
          osm_type?: string | null;
          phone?: string | null;
          region_code?: string;
          socials?: NonNullable<Json>;
          status?: string;
          updated_at?: string;
          website?: string | null;
          website_source?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "businesses_region_code_fkey";
            columns: ["region_code"];
            isOneToOne: false;
            referencedRelation: "prospect_regions";
            referencedColumns: ["code"];
          },
        ];
      };
      eval_cases: {
        Row: {
          created_at: string;
          expected_risk_level: string | null;
          expected_score_max: number | null;
          expected_score_min: number | null;
          expected_verdict: string;
          id: number;
          job_snapshot: NonNullable<Json>;
          note: string | null;
          origin: string;
          slug: string;
          source_job_id: number | null;
          tags: string[];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          expected_risk_level?: string | null;
          expected_score_max?: number | null;
          expected_score_min?: number | null;
          expected_verdict: string;
          id?: never;
          job_snapshot: NonNullable<Json>;
          note?: string | null;
          origin?: string;
          slug: string;
          source_job_id?: number | null;
          tags?: string[];
        };
        Update: {
          created_at?: string;
          expected_risk_level?: string | null;
          expected_score_max?: number | null;
          expected_score_min?: number | null;
          expected_verdict?: string;
          id?: never;
          job_snapshot?: NonNullable<Json>;
          note?: string | null;
          origin?: string;
          slug?: string;
          source_job_id?: number | null;
          tags?: string[];
        };
        Relationships: [
          {
            foreignKeyName: "eval_cases_source_job_id_fkey";
            columns: ["source_job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      feedback: {
        Row: {
          ai_was_wrong: boolean;
          created_at: string;
          decision: string;
          id: number;
          job_id: number;
          note: string | null;
          reason_code: string | null;
        };
        ComputedFields: never;
        Insert: {
          ai_was_wrong?: boolean;
          created_at?: string;
          decision: string;
          id?: never;
          job_id: number;
          note?: string | null;
          reason_code?: string | null;
        };
        Update: {
          ai_was_wrong?: boolean;
          created_at?: string;
          decision?: string;
          id?: never;
          job_id?: number;
          note?: string | null;
          reason_code?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "feedback_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      jobs: {
        Row: {
          analysis_attempts: number;
          analysis_status: string;
          attractiveness: string | null;
          bids_count: number | null;
          budget_max: number | null;
          budget_min: number | null;
          budget_type: string;
          category: string | null;
          content_hash: string;
          created_at: string;
          currency: string | null;
          description: string;
          duplicate_of: number | null;
          effective_hourly_rate_czk: number | null;
          estimated_hours_likely: number | null;
          external_id: string;
          fetched_at: string;
          final_score: number | null;
          id: number;
          language: string | null;
          next_retry_at: string | null;
          notes: string | null;
          posted_at: string | null;
          prefilter_reason: string | null;
          priority_score: number | null;
          raw: NonNullable<Json>;
          risk_level: string | null;
          risk_signals: NonNullable<Json>;
          search: unknown;
          source_id: number;
          status: string;
          title: string;
          triage_score: number | null;
          uncertain: boolean;
          updated_at: string;
          url: string | null;
        };
        ComputedFields: never;
        Insert: {
          analysis_attempts?: number;
          analysis_status?: string;
          attractiveness?: string | null;
          bids_count?: number | null;
          budget_max?: number | null;
          budget_min?: number | null;
          budget_type?: string;
          category?: string | null;
          content_hash: string;
          created_at?: string;
          currency?: string | null;
          description?: string;
          duplicate_of?: number | null;
          effective_hourly_rate_czk?: number | null;
          estimated_hours_likely?: number | null;
          external_id: string;
          fetched_at?: string;
          final_score?: number | null;
          id?: never;
          language?: string | null;
          next_retry_at?: string | null;
          notes?: string | null;
          posted_at?: string | null;
          prefilter_reason?: string | null;
          priority_score?: number | null;
          raw?: NonNullable<Json>;
          risk_level?: string | null;
          risk_signals?: NonNullable<Json>;
          search?: never;
          source_id: number;
          status?: string;
          title: string;
          triage_score?: number | null;
          uncertain?: boolean;
          updated_at?: string;
          url?: string | null;
        };
        Update: {
          analysis_attempts?: number;
          analysis_status?: string;
          attractiveness?: string | null;
          bids_count?: number | null;
          budget_max?: number | null;
          budget_min?: number | null;
          budget_type?: string;
          category?: string | null;
          content_hash?: string;
          created_at?: string;
          currency?: string | null;
          description?: string;
          duplicate_of?: number | null;
          effective_hourly_rate_czk?: number | null;
          estimated_hours_likely?: number | null;
          external_id?: string;
          fetched_at?: string;
          final_score?: number | null;
          id?: never;
          language?: string | null;
          next_retry_at?: string | null;
          notes?: string | null;
          posted_at?: string | null;
          prefilter_reason?: string | null;
          priority_score?: number | null;
          raw?: NonNullable<Json>;
          risk_level?: string | null;
          risk_signals?: NonNullable<Json>;
          search?: never;
          source_id?: number;
          status?: string;
          title?: string;
          triage_score?: number | null;
          uncertain?: boolean;
          updated_at?: string;
          url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "jobs_duplicate_of_fkey";
            columns: ["duplicate_of"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "jobs_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "sources";
            referencedColumns: ["id"];
          },
        ];
      };
      llm_calls: {
        Row: {
          agent: string | null;
          agent_run_id: number | null;
          cached_tokens: number | null;
          cost_usd: number;
          created_at: string;
          error: string | null;
          http_status: number | null;
          id: number;
          latency_ms: number | null;
          model: string;
          provider: string;
          route: string;
          run_id: number | null;
          status: string;
          tokens_in: number | null;
          tokens_out: number | null;
        };
        ComputedFields: never;
        Insert: {
          agent?: string | null;
          agent_run_id?: number | null;
          cached_tokens?: number | null;
          cost_usd?: number;
          created_at?: string;
          error?: string | null;
          http_status?: number | null;
          id?: never;
          latency_ms?: number | null;
          model: string;
          provider: string;
          route: string;
          run_id?: number | null;
          status: string;
          tokens_in?: number | null;
          tokens_out?: number | null;
        };
        Update: {
          agent?: string | null;
          agent_run_id?: number | null;
          cached_tokens?: number | null;
          cost_usd?: number;
          created_at?: string;
          error?: string | null;
          http_status?: number | null;
          id?: never;
          latency_ms?: number | null;
          model?: string;
          provider?: string;
          route?: string;
          run_id?: number | null;
          status?: string;
          tokens_in?: number | null;
          tokens_out?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "llm_calls_agent_run_id_fkey";
            columns: ["agent_run_id"];
            isOneToOne: false;
            referencedRelation: "agent_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "llm_calls_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "runs";
            referencedColumns: ["id"];
          },
        ];
      };
      market_reports: {
        Row: {
          created_at: string;
          id: number;
          metrics: NonNullable<Json>;
          model: string | null;
          summary: string | null;
          week_start: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: never;
          metrics: NonNullable<Json>;
          model?: string | null;
          summary?: string | null;
          week_start: string;
        };
        Update: {
          created_at?: string;
          id?: never;
          metrics?: NonNullable<Json>;
          model?: string | null;
          summary?: string | null;
          week_start?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          channel: string;
          dedupe_key: string;
          id: number;
          job_id: number | null;
          kind: string;
          payload: NonNullable<Json>;
          sent_at: string;
        };
        ComputedFields: never;
        Insert: {
          channel: string;
          dedupe_key: string;
          id?: never;
          job_id?: number | null;
          kind: string;
          payload?: NonNullable<Json>;
          sent_at?: string;
        };
        Update: {
          channel?: string;
          dedupe_key?: string;
          id?: never;
          job_id?: number | null;
          kind?: string;
          payload?: NonNullable<Json>;
          sent_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      outcomes: {
        Row: {
          actual_hours: number | null;
          client_rating: number | null;
          completed_at: string | null;
          created_at: string;
          currency: string | null;
          invoiced_amount: number | null;
          job_id: number;
          note: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          actual_hours?: number | null;
          client_rating?: number | null;
          completed_at?: string | null;
          created_at?: string;
          currency?: string | null;
          invoiced_amount?: number | null;
          job_id: number;
          note?: string | null;
          updated_at?: string;
        };
        Update: {
          actual_hours?: number | null;
          client_rating?: number | null;
          completed_at?: string | null;
          created_at?: string;
          currency?: string | null;
          invoiced_amount?: number | null;
          job_id?: number;
          note?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "outcomes_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: true;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      pipeline_events: {
        Row: {
          created_at: string;
          from_status: string | null;
          id: number;
          job_id: number;
          note: string | null;
          to_status: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          from_status?: string | null;
          id?: never;
          job_id: number;
          note?: string | null;
          to_status: string;
        };
        Update: {
          created_at?: string;
          from_status?: string | null;
          id?: never;
          job_id?: number;
          note?: string | null;
          to_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pipeline_events_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      profile: {
        Row: {
          created_at: string;
          data: NonNullable<Json>;
          note: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          data: NonNullable<Json>;
          note?: string | null;
          version: number;
        };
        Update: {
          created_at?: string;
          data?: NonNullable<Json>;
          note?: string | null;
          version?: number;
        };
        Relationships: [];
      };
      proposals: {
        Row: {
          action_plan: NonNullable<Json>;
          analysis_id: number | null;
          clarifying_questions: NonNullable<Json>;
          created_at: string;
          critic_review: Json | null;
          critic_score: number | null;
          edited_pitch_text: string | null;
          execution_prompts: NonNullable<Json>;
          id: number;
          job_id: number;
          pitch_language: string | null;
          pitch_style: string | null;
          pitch_text: string | null;
          prompt_version: string | null;
          regeneration_note: string | null;
          risks: NonNullable<Json>;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          action_plan?: NonNullable<Json>;
          analysis_id?: number | null;
          clarifying_questions?: NonNullable<Json>;
          created_at?: string;
          critic_review?: Json | null;
          critic_score?: number | null;
          edited_pitch_text?: string | null;
          execution_prompts?: NonNullable<Json>;
          id?: never;
          job_id: number;
          pitch_language?: string | null;
          pitch_style?: string | null;
          pitch_text?: string | null;
          prompt_version?: string | null;
          regeneration_note?: string | null;
          risks?: NonNullable<Json>;
          updated_at?: string;
        };
        Update: {
          action_plan?: NonNullable<Json>;
          analysis_id?: number | null;
          clarifying_questions?: NonNullable<Json>;
          created_at?: string;
          critic_review?: Json | null;
          critic_score?: number | null;
          edited_pitch_text?: string | null;
          execution_prompts?: NonNullable<Json>;
          id?: never;
          job_id?: number;
          pitch_language?: string | null;
          pitch_style?: string | null;
          pitch_text?: string | null;
          prompt_version?: string | null;
          regeneration_note?: string | null;
          risks?: NonNullable<Json>;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "proposals_analysis_id_fkey";
            columns: ["analysis_id"];
            isOneToOne: false;
            referencedRelation: "analyses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "proposals_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      prospect_regions: {
        Row: {
          code: string;
          created_at: string;
          cursor: NonNullable<Json>;
          enabled: boolean;
          last_collected_at: string | null;
          name: string;
          priority: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          cursor?: NonNullable<Json>;
          enabled?: boolean;
          last_collected_at?: string | null;
          name: string;
          priority?: number;
          updated_at?: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          cursor?: NonNullable<Json>;
          enabled?: boolean;
          last_collected_at?: string | null;
          name?: string;
          priority?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      runs: {
        Row: {
          cost_usd: number;
          errors: NonNullable<Json>;
          finished_at: string | null;
          id: number;
          items_analyzed: number;
          items_found: number;
          items_new: number;
          meta: NonNullable<Json>;
          source_id: number | null;
          started_at: string;
          status: string;
          tokens_in: number;
          tokens_out: number;
          trigger: string;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          cost_usd?: number;
          errors?: NonNullable<Json>;
          finished_at?: string | null;
          id?: never;
          items_analyzed?: number;
          items_found?: number;
          items_new?: number;
          meta?: NonNullable<Json>;
          source_id?: number | null;
          started_at?: string;
          status?: string;
          tokens_in?: number;
          tokens_out?: number;
          trigger?: string;
          type: string;
        };
        Update: {
          cost_usd?: number;
          errors?: NonNullable<Json>;
          finished_at?: string | null;
          id?: never;
          items_analyzed?: number;
          items_found?: number;
          items_new?: number;
          meta?: NonNullable<Json>;
          source_id?: number | null;
          started_at?: string;
          status?: string;
          tokens_in?: number;
          tokens_out?: number;
          trigger?: string;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "runs_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "sources";
            referencedColumns: ["id"];
          },
        ];
      };
      samples: {
        Row: {
          content: string | null;
          created_at: string;
          critic_review: Json | null;
          critic_score: number | null;
          id: number;
          job_id: number;
          model: string | null;
          storage_path: string | null;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          content?: string | null;
          created_at?: string;
          critic_review?: Json | null;
          critic_score?: number | null;
          id?: never;
          job_id: number;
          model?: string | null;
          storage_path?: string | null;
          type: string;
        };
        Update: {
          content?: string | null;
          created_at?: string;
          critic_review?: Json | null;
          critic_score?: number | null;
          id?: never;
          job_id?: number;
          model?: string | null;
          storage_path?: string | null;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "samples_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
      sources: {
        Row: {
          config: NonNullable<Json>;
          created_at: string;
          enabled: boolean;
          error_count: number;
          http_cache: NonNullable<Json>;
          id: number;
          language: string | null;
          last_error: string | null;
          last_run_at: string | null;
          last_status: string | null;
          name: string;
          slug: string;
          type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          error_count?: number;
          http_cache?: NonNullable<Json>;
          id?: never;
          language?: string | null;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          name: string;
          slug: string;
          type: string;
          updated_at?: string;
        };
        Update: {
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          error_count?: number;
          http_cache?: NonNullable<Json>;
          id?: never;
          language?: string | null;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          name?: string;
          slug?: string;
          type?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      work_logs: {
        Row: {
          created_at: string;
          id: number;
          job_id: number;
          minutes: number;
          note: string | null;
          started_at: string | null;
          step: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: never;
          job_id: number;
          minutes: number;
          note?: string | null;
          started_at?: string | null;
          step?: string | null;
        };
        Update: {
          created_at?: string;
          id?: never;
          job_id?: number;
          minutes?: number;
          note?: string | null;
          started_at?: string | null;
          step?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "work_logs_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      prospect_region_stats: {
        Row: {
          audited: number | null;
          collected: number | null;
          contacted: number | null;
          leads: number | null;
          region_code: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      change_job_status: {
        Args: { p_job_id: number; p_note?: string; p_status: string };
        Returns: undefined;
      };
      save_profile: { Args: { p_data: Json; p_note?: string }; Returns: number };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
