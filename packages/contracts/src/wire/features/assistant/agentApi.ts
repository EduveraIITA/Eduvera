/** Shared declaration-only contracts used by the universal frontend.
 * Keep domain authority and HTTP execution with the owning services. */
import type { AssistantInputRequest } from '../../../assistant-input-request-contract.js';
import type { AssistantNavigationResult } from '../../../assistant-navigation-contract.js';

export interface AgentChartData {
  interval?:'monthly'|'weekly';
  kind:'line'|'bar'|'donut'; title:string; scope:string; from:string; to:string; unit:'percent'|'records';
  points:Array<{label:string;value:number|null;detail:string;date?:string;end?:string}>;
  note:string; total:number; shown:number;
}

export interface AgentSource { id: string; title: string; href: string; retrieved_at: string; capability: string; chart?:AgentChartData }

export interface AgentPublicWebSource { id:string; title:string; url:string; description?:string }

export interface AgentAction {
  capability?: string;
  reference_paths?: readonly string[];
  assignment_preview?: { title: string; revision: number; response: string; files: Array<{original_name:string; size_bytes:number}> };
  contract?: {
    version:string; effect:'low_impact'|'consequential'; control:'monitored'|'approval'; presentation:'receipt'|'action_review';
    summary:string; confirmation_label?:string; reversible_with?:string;
  };
  preview?: {
    kind?: 'student_attendance'|'class_attendance'; student?: string; class_name?: string; date: string;
    previous_status?: string; status?: string; reason?: string; remarks?: string; register_note: string;
    records?:Array<{student:string;status?:string;remarks?:string}>;
  };
  id: string; title: string; status: 'pending'|'executing'|'succeeded'|'rejected'|'expired'|'stale'|'failed'|'uncertain';
  input: { id?: string; body?: Record<string,unknown>; basis_id: string }; labels: Record<string,string>; href: string; expires_at: string;
  receipt: { message?: string; request_id?: string; completed_at?: string; href?: string } | null;
}

export interface AgentRun { id:string; question:string; answer:string; status:'running'|'completed'|'confirmation'|'failed'|'cancelled'; progress:string; provider:string; model:string; evidence:AgentSource[]; public_web_sources?:AgentPublicWebSource[]; action:AgentAction|null; created_at:string; input_request?:AssistantInputRequest; navigation?:AssistantNavigationResult }

export interface AgentThread { id:string; title:string; runs:AgentRun[] }

/** A wake-up hint for the exact owned run. Use thread detail to display results or approvals. */
export interface AgentRunLifecycle {
  version: '1';
  thread_id: string;
  run_id: string;
  phase: 'running' | 'review' | 'applying' | 'settled' | 'reconcile';
}

export interface ThreadSummary { id:string; title:string; updated_at:string }

export interface AgentStatus { provider:string; model:string; ready:boolean; public_web_available?:boolean; run_lifecycle_protocol?:'1'; input_request_protocol?:'2'; navigation_protocol?:'1'; local:boolean; tools:number; pro_features_enabled:boolean; confirmation_required:boolean; capability_contract?:{version:string;controls:Record<string,number>} }
