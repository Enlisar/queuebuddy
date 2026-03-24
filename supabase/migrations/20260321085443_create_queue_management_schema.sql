/*
  # Queue Management System Schema

  ## Tables Created
  
  ### 1. queues
  Stores information about each queue created by cashiers
  - `id` (uuid, primary key) - Unique queue identifier
  - `name` (text) - Queue name/description
  - `created_at` (timestamptz) - Queue creation timestamp
  - `is_active` (boolean) - Whether queue is currently active
  - `current_serving` (integer) - Current queue number being served
  
  ### 2. queue_members
  Stores information about people in queues
  - `id` (uuid, primary key) - Unique member identifier
  - `queue_id` (uuid, foreign key) - Reference to queues table
  - `queue_number` (integer) - Member's position number in queue
  - `joined_at` (timestamptz) - When member joined the queue
  - `status` (text) - Member status: 'waiting', 'served', 'skipped'
  
  ## Security
  - Enable RLS on all tables
  - Allow public read access to queues and queue_members (for real-time updates)
  - Allow public insert/update for queue management functionality
  
  ## Notes
  - Real-time subscriptions will be used for live updates
  - Queue numbers are auto-incremented based on existing members
*/

-- Create queues table
CREATE TABLE IF NOT EXISTS queues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT 'Queue',
  created_at timestamptz DEFAULT now(),
  is_active boolean DEFAULT true,
  current_serving integer DEFAULT 0
);

-- Create queue_members table
CREATE TABLE IF NOT EXISTS queue_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  queue_number integer NOT NULL,
  joined_at timestamptz DEFAULT now(),
  status text DEFAULT 'waiting' CHECK (status IN ('waiting', 'served', 'skipped'))
);

-- Create index for faster queries
CREATE INDEX IF NOT EXISTS idx_queue_members_queue_id ON queue_members(queue_id);
CREATE INDEX IF NOT EXISTS idx_queue_members_status ON queue_members(status);

-- Enable RLS
ALTER TABLE queues ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_members ENABLE ROW LEVEL SECURITY;

-- RLS Policies for queues table
CREATE POLICY "Allow public read access to queues"
  ON queues FOR SELECT
  TO public
  USING (true);

CREATE POLICY "Allow public insert to queues"
  ON queues FOR INSERT
  TO public
  WITH CHECK (true);

CREATE POLICY "Allow public update to queues"
  ON queues FOR UPDATE
  TO public
  USING (true)
  WITH CHECK (true);

-- RLS Policies for queue_members table
CREATE POLICY "Allow public read access to queue members"
  ON queue_members FOR SELECT
  TO public
  USING (true);

CREATE POLICY "Allow public insert to queue members"
  ON queue_members FOR INSERT
  TO public
  WITH CHECK (true);

CREATE POLICY "Allow public update to queue members"
  ON queue_members FOR UPDATE
  TO public
  USING (true)
  WITH CHECK (true);