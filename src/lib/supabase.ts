import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export interface Queue {
  id: string;
  name: string;
  created_at: string;
  is_active: boolean;
  current_serving: number;
}

export interface QueueMember {
  id: string;
  queue_id: string;
  queue_number: number;
  joined_at: string;
  status: 'waiting' | 'served' | 'skipped';
}
