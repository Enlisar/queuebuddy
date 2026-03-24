import { useState, useEffect, useRef } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, Queue, QueueMember } from '../lib/supabase';
import { Clock, Users, CheckCircle, X, Hand } from 'lucide-react';

interface UserQueueProps {
  queueId: string;
}

export default function UserQueue({ queueId }: UserQueueProps) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [myMember, setMyMember] = useState<QueueMember | null>(null);
  const [waitingAhead, setWaitingAhead] = useState(0);
  const [loading, setLoading] = useState(true);
  const [timeRemaining, setTimeRemaining] = useState(240);
  const [allMembers, setAllMembers] = useState<QueueMember[]>([]);
  const [hasArrived, setHasArrived] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const subscriptionsRef = useRef<RealtimeChannel[]>([]);
  const myMemberIdRef = useRef<string | null>(null);
  const memberPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const queuePollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    loadQueue();
    loadAllMembers();
    checkExistingMembership();
    subscribeToUpdates();

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (queuePollRef.current) {
        clearInterval(queuePollRef.current);
        queuePollRef.current = null;
      }
      if (memberPollRef.current) {
        clearInterval(memberPollRef.current);
        memberPollRef.current = null;
      }
      subscriptionsRef.current.forEach((sub) => {
        supabase.removeChannel(sub);
      });
    };
  }, [queueId]);

  useEffect(() => {
    if (myMember?.status === 'waiting' && !hasArrived && !timerRef.current) {
      startTimer();
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [myMember?.id, hasArrived]);

  useEffect(() => {
    myMemberIdRef.current = myMember?.id ?? null;
  }, [myMember?.id]);

  useEffect(() => {
    if (!myMember) {
      setWaitingAhead(0);
      return;
    }

    const ahead = allMembers.filter(
      (m) => m.status === 'waiting' && m.queue_number < myMember.queue_number
    ).length;
    setWaitingAhead(ahead);
  }, [allMembers, myMember]);

  useEffect(() => {
    if (queuePollRef.current) {
      clearInterval(queuePollRef.current);
      queuePollRef.current = null;
    }

    // Fallback queue sync in case realtime updates are delayed/missed.
    queuePollRef.current = setInterval(() => {
      loadQueue();
      loadAllMembers();
    }, 1000);

    return () => {
      if (queuePollRef.current) {
        clearInterval(queuePollRef.current);
        queuePollRef.current = null;
      }
    };
  }, [queueId]);

  useEffect(() => {
    if (memberPollRef.current) {
      clearInterval(memberPollRef.current);
      memberPollRef.current = null;
    }

    if (!myMember?.id) return;

    // Fallback status sync in case realtime updates are delayed/missed.
    memberPollRef.current = setInterval(async () => {
      const { data, error } = await supabase
        .from('queue_members')
        .select('*')
        .eq('id', myMember.id)
        .maybeSingle();

      if (!error && data) {
        setMyMember((prev) => {
          if (!prev) return data;
          if (prev.status !== data.status) return data;
          return prev;
        });
      }
    }, 1000);

    return () => {
      if (memberPollRef.current) {
        clearInterval(memberPollRef.current);
        memberPollRef.current = null;
      }
    };
  }, [myMember?.id]);

  async function loadQueue() {
    const { data, error } = await supabase
      .from('queues')
      .select('*')
      .eq('id', queueId)
      .maybeSingle();

    if (!error && data) {
      setQueue(data);
    }
    setLoading(false);
  }

  async function loadAllMembers() {
    const { data, error } = await supabase
      .from('queue_members')
      .select('*')
      .eq('queue_id', queueId)
      .order('queue_number', { ascending: true });

    if (!error && data) {
      setAllMembers(data);
    }
  }

  async function checkExistingMembership() {
    const memberId = localStorage.getItem(`queue-member-${queueId}`);
    if (!memberId) return;

    const { data, error } = await supabase
      .from('queue_members')
      .select('*')
      .eq('id', memberId)
      .eq('queue_id', queueId)
      .maybeSingle();

    if (!error && data) {
      setMyMember(data);
      if (data.status === 'waiting') {
        setTimeRemaining(240);
      }
    }
  }

  function startTimer() {
    let seconds = 240;
    timerRef.current = setInterval(async () => {
      seconds--;
      setTimeRemaining(seconds);

      if (seconds <= 0) {
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        await skipMember();
      }
    }, 1000);
  }

  async function skipMember() {
    if (!myMember) return;

    await supabase
      .from('queue_members')
      .update({ status: 'skipped' })
      .eq('id', myMember.id);

    setMyMember({ ...myMember, status: 'skipped' });
  }

  async function personArrived() {
    if (!myMember) return;

    setHasArrived(true);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function subscribeToUpdates() {
    const queueChannel = supabase
      .channel(`queue-updates-${queueId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'queues',
          filter: `id=eq.${queueId}`,
        },
        (payload) => {
          setQueue(payload.new as Queue);
        }
      )
      .subscribe();

    const membersChannel = supabase
      .channel(`queue-members-${queueId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'queue_members',
          filter: `queue_id=eq.${queueId}`,
        },
        async (payload) => {
          await loadAllMembers();

          if (
            payload.eventType === 'UPDATE' &&
            payload.new.id === myMemberIdRef.current
          ) {
            setMyMember(payload.new as QueueMember);
            if (payload.new.status !== 'waiting' && timerRef.current) {
              clearInterval(timerRef.current);
              timerRef.current = null;
            }
          }
        }
      )
      .subscribe();

    subscriptionsRef.current = [queueChannel, membersChannel];
  }

  async function joinQueue() {
    if (!queue) return;

    const { data: existingMembers } = await supabase
      .from('queue_members')
      .select('queue_number')
      .eq('queue_id', queueId)
      .order('queue_number', { ascending: false })
      .limit(1);

    const nextNumber =
      existingMembers && existingMembers.length > 0
        ? existingMembers[0].queue_number + 1
        : 1;

    const { data, error } = await supabase
      .from('queue_members')
      .insert([
        {
          queue_id: queueId,
          queue_number: nextNumber,
          status: 'waiting',
        },
      ])
      .select()
      .single();

    if (!error && data) {
      setMyMember(data);
      setTimeRemaining(240);
      setHasArrived(false);
      localStorage.setItem(`queue-member-${queueId}`, data.id);
      await loadAllMembers();
    }
  }

  async function dismissQueue() {
    if (!myMember) return;

    if (!window.confirm('Are you sure you want to leave the queue?')) {
      return;
    }

    await supabase.from('queue_members').delete().eq('id', myMember.id);

    localStorage.removeItem(`queue-member-${queueId}`);
    setMyMember(null);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-blue-100 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading queue...</p>
        </div>
      </div>
    );
  }

  if (!queue) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-red-50 to-red-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center">
          <div className="text-red-500 mb-4">
            <Users className="w-16 h-16 mx-auto" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mb-2">Queue Not Found</h1>
          <p className="text-slate-600">
            This queue does not exist or has been closed.
          </p>
        </div>
      </div>
    );
  }

  if (myMember?.status === 'served') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center">
          <div className="text-green-500 mb-4">
            <CheckCircle className="w-20 h-20 mx-auto" />
          </div>
          <h1 className="text-3xl font-bold text-slate-900 mb-2">
            You've Been Served!
          </h1>
          <p className="text-slate-600 mb-6">Thank you for your patience.</p>
          <button
            onClick={() => {
              localStorage.removeItem(`queue-member-${queueId}`);
              setMyMember(null);
            }}
            className="px-6 py-3 bg-green-600 hover:bg-green-700 text-white font-medium rounded-lg transition"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  if (myMember?.status === 'skipped') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-yellow-50 to-yellow-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center">
          <div className="text-yellow-500 mb-4">
            <X className="w-20 h-20 mx-auto" />
          </div>
          <h1 className="text-3xl font-bold text-slate-900 mb-2">
            Your Turn Expired
          </h1>
          <p className="text-slate-600 mb-6">
            You didn't arrive within 4 minutes. You've been removed from the queue.
          </p>
          <button
            onClick={() => {
              localStorage.removeItem(`queue-member-${queueId}`);
              setMyMember(null);
            }}
            className="px-6 py-3 bg-slate-600 hover:bg-slate-700 text-white font-medium rounded-lg transition"
          >
            OK
          </button>
        </div>
      </div>
    );
  }

  if (!myMember) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-blue-50 to-blue-100 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full">
          <div className="text-center mb-6">
            <Users className="w-16 h-16 mx-auto text-blue-600 mb-4" />
            <h1 className="text-3xl font-bold text-slate-900 mb-2">
              {queue.name}
            </h1>
            <p className="text-slate-600">Join the queue to get your number</p>
          </div>

          <div className="bg-slate-50 rounded-lg p-4 mb-6 border border-slate-200">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm text-slate-600">Currently Serving</span>
              <span className="text-2xl font-bold text-blue-600">
                #{queue.current_serving}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-600">Total Waiting</span>
              <span className="text-2xl font-bold text-slate-900">
                {allMembers.filter((m) => m.status === 'waiting').length}
              </span>
            </div>
          </div>

          <button
            onClick={joinQueue}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-4 rounded-lg transition text-lg"
          >
            Join Queue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-blue-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full">
        <div className="text-center mb-8">
          <h1 className="text-xl font-semibold text-slate-700 mb-4">
            {queue.name}
          </h1>
          <div className="mb-6">
            <div className="text-6xl font-bold text-blue-600 mb-2">
              #{myMember.queue_number}
            </div>
            <p className="text-slate-600">Your Queue Number</p>
          </div>
        </div>

        <div className="space-y-4 mb-6">
          <div className="bg-blue-50 rounded-lg p-6 border border-blue-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Clock className="w-6 h-6 text-blue-600" />
                <span className="text-slate-700 font-medium">Now Serving</span>
              </div>
              <span className="text-3xl font-bold text-blue-600">
                #{queue.current_serving}
              </span>
            </div>
          </div>

          <div className="bg-slate-50 rounded-lg p-6 border border-slate-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Users className="w-6 h-6 text-slate-600" />
                <span className="text-slate-700 font-medium">Ahead of You</span>
              </div>
              <span className="text-3xl font-bold text-slate-900">
                {waitingAhead}
              </span>
            </div>
          </div>

          {!hasArrived && (
            <div
              className={`rounded-lg p-6 border text-center ${
                timeRemaining <= 60
                  ? 'bg-red-50 border-red-200'
                  : 'bg-amber-50 border-amber-200'
              }`}
            >
              <div className="text-sm font-medium mb-2 text-slate-600">
                Time Remaining
              </div>
              <div
                className={`text-4xl font-bold font-mono ${
                  timeRemaining <= 60 ? 'text-red-600' : 'text-amber-600'
                }`}
              >
                {formatTime(timeRemaining)}
              </div>
              <div className="text-xs text-slate-500 mt-2">
                You have 4 minutes to arrive
              </div>
            </div>
          )}

          {hasArrived && (
            <div className="rounded-lg p-6 border text-center bg-green-50 border-green-200">
              <div className="text-sm font-medium mb-2 text-green-700">
                Status
              </div>
              <div className="text-2xl font-bold text-green-600">
                You've Arrived!
              </div>
              <div className="text-xs text-green-600 mt-2">
                Waiting to be called
              </div>
            </div>
          )}
        </div>

        {waitingAhead === 0 && queue.current_serving < myMember.queue_number && !hasArrived && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center mb-4">
            <p className="text-green-700 font-semibold">You're next!</p>
          </div>
        )}

        {queue.current_serving === myMember.queue_number && !hasArrived && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-center mb-4 animate-pulse">
            <p className="text-yellow-700 font-bold text-lg">It's your turn!</p>
            <p className="text-yellow-600 text-sm mt-1">
              Please proceed to the counter
            </p>
          </div>
        )}

        <div className="space-y-3">
          {!hasArrived && queue.current_serving === myMember.queue_number && (
            <button
              onClick={personArrived}
              className="w-full bg-green-600 hover:bg-green-700 text-white font-semibold py-3 rounded-lg transition flex items-center justify-center gap-2"
            >
              <Hand className="w-5 h-5" />
              I Have Arrived
            </button>
          )}

          <button
            onClick={dismissQueue}
            className="w-full bg-red-100 hover:bg-red-200 text-red-700 font-medium py-3 rounded-lg transition flex items-center justify-center gap-2"
          >
            <X className="w-5 h-5" />
            Leave Queue
          </button>
        </div>

        <div className="mt-6 pt-6 border-t border-slate-200 text-center">
          <p className="text-sm text-slate-500">Updates in real-time</p>
        </div>
      </div>
    </div>
  );
}
