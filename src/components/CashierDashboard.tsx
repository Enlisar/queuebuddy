import { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, Queue, QueueMember } from '../lib/supabase';
import { Users, Plus, QrCode, Trash2, CheckCircle } from 'lucide-react';

export default function CashierDashboard() {
  const [queues, setQueues] = useState<Queue[]>([]);
  const [selectedQueue, setSelectedQueue] = useState<Queue | null>(null);
  const [queueMembers, setQueueMembers] = useState<QueueMember[]>([]);
  const [showQR, setShowQR] = useState(false);
  const [queueName, setQueueName] = useState('');
  const queueChannelRef = useRef<RealtimeChannel | null>(null);
  const queueMembersChannelRef = useRef<RealtimeChannel | null>(null);
  const queuesPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const queueMembersPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    loadQueues();
    subscribeToQueuesChanges();
    return () => {
      if (queueChannelRef.current) {
        supabase.removeChannel(queueChannelRef.current);
        queueChannelRef.current = null;
      }
      if (queueMembersChannelRef.current) {
        supabase.removeChannel(queueMembersChannelRef.current);
        queueMembersChannelRef.current = null;
      }
      if (queuesPollRef.current) {
        clearInterval(queuesPollRef.current);
        queuesPollRef.current = null;
      }
      if (queueMembersPollRef.current) {
        clearInterval(queueMembersPollRef.current);
        queueMembersPollRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (queuesPollRef.current) {
      clearInterval(queuesPollRef.current);
    }
    // Fallback refresh in case realtime events are delayed/missed.
    queuesPollRef.current = setInterval(() => {
      loadQueues();
    }, 2000);

    return () => {
      if (queuesPollRef.current) {
        clearInterval(queuesPollRef.current);
        queuesPollRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (selectedQueue) {
      loadQueueMembers(selectedQueue.id);
      subscribeToQueueMemberChanges(selectedQueue.id);
      if (queueMembersPollRef.current) {
        clearInterval(queueMembersPollRef.current);
      }
      // Keep selected queue view fresh even when realtime drops.
      queueMembersPollRef.current = setInterval(() => {
        loadQueueMembers(selectedQueue.id);
      }, 1500);
    } else {
      setQueueMembers([]);
      if (queueMembersChannelRef.current) {
        supabase.removeChannel(queueMembersChannelRef.current);
        queueMembersChannelRef.current = null;
      }
      if (queueMembersPollRef.current) {
        clearInterval(queueMembersPollRef.current);
        queueMembersPollRef.current = null;
      }
    }

    return () => {
      if (queueMembersPollRef.current) {
        clearInterval(queueMembersPollRef.current);
        queueMembersPollRef.current = null;
      }
    };
  }, [selectedQueue]);

  async function loadQueues() {
    const { data, error } = await supabase
      .from('queues')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (!error && data) {
      setQueues(data);
    }
  }

  async function loadQueueMembers(queueId: string) {
    const { data, error } = await supabase
      .from('queue_members')
      .select('*')
      .eq('queue_id', queueId)
      .order('queue_number', { ascending: true });

    if (!error && data) {
      setQueueMembers(data);
    }
  }

  function subscribeToQueuesChanges() {
    if (queueChannelRef.current) {
      supabase.removeChannel(queueChannelRef.current);
      queueChannelRef.current = null;
    }

    const channel = supabase
      .channel('queues-changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'queues',
        },
        (payload) => {
          if (payload.eventType === 'UPDATE') {
            const updatedQueue = payload.new as Queue;
            if (!updatedQueue.is_active) {
              setQueues((prev) => prev.filter((q) => q.id !== updatedQueue.id));
              if (selectedQueue?.id === updatedQueue.id) {
                setSelectedQueue(null);
              }
            } else {
              setQueues((prev) =>
                prev.map((q) => (q.id === updatedQueue.id ? updatedQueue : q))
              );
              if (selectedQueue?.id === updatedQueue.id) {
                setSelectedQueue(updatedQueue);
              }
            }
          } else if (payload.eventType === 'INSERT') {
            setQueues((prev) => [payload.new as Queue, ...prev]);
          }
        }
      )
      .subscribe();

    queueChannelRef.current = channel;
  }

  function subscribeToQueueMemberChanges(queueId: string) {
    if (queueMembersChannelRef.current) {
      supabase.removeChannel(queueMembersChannelRef.current);
      queueMembersChannelRef.current = null;
    }

    const channel = supabase
      .channel(`queue-members-${queueId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'queue_members',
          filter: `queue_id=eq.${queueId}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            setQueueMembers((prev) =>
              prev.filter((m) => m.id !== payload.old.id)
            );
          } else if (payload.eventType === 'UPDATE') {
            setQueueMembers((prev) =>
              prev.map((m) => (m.id === payload.new.id ? (payload.new as QueueMember) : m))
            );
          } else if (payload.eventType === 'INSERT') {
            setQueueMembers((prev) => {
              const updated = [...prev, payload.new as QueueMember];
              return updated.sort((a, b) => a.queue_number - b.queue_number);
            });
          }
        }
      )
      .subscribe();

    queueMembersChannelRef.current = channel;
  }

  async function createQueue() {
    if (!queueName.trim()) {
      alert('Please enter a queue name');
      return;
    }

    const { data, error } = await supabase
      .from('queues')
      .insert([{ name: queueName, is_active: true, current_serving: 0 }])
      .select()
      .single();

    if (!error && data) {
      setSelectedQueue(data);
      setQueueName('');
      setShowQR(true);
    }
  }

  async function personArrived() {
    if (!selectedQueue) return;

    const waitingMembers = queueMembers.filter((m) => m.status === 'waiting');
    if (waitingMembers.length === 0) {
      alert('No one in queue');
      return;
    }

    const nextMember = waitingMembers[0];

    const { error: memberError } = await supabase
      .from('queue_members')
      .update({ status: 'served' })
      .eq('id', nextMember.id);

    if (memberError) {
      alert('Failed to update queue member status');
      return;
    }

    const { error: queueError } = await supabase
      .from('queues')
      .update({ current_serving: nextMember.queue_number })
      .eq('id', selectedQueue.id);

    if (queueError) {
      alert('Failed to update queue serving number');
      return;
    }

    // Update local state immediately so UI responds without waiting for realtime.
    setQueueMembers((prev) =>
      prev.map((member) =>
        member.id === nextMember.id ? { ...member, status: 'served' } : member
      )
    );
    setSelectedQueue((prev) =>
      prev ? { ...prev, current_serving: nextMember.queue_number } : prev
    );
    setQueues((prev) =>
      prev.map((queue) =>
        queue.id === selectedQueue.id
          ? { ...queue, current_serving: nextMember.queue_number }
          : queue
      )
    );
  }

  async function deleteQueue() {
    if (!selectedQueue) return;

    if (!window.confirm(`Delete queue "${selectedQueue.name}"? This cannot be undone.`)) {
      return;
    }

    await supabase
      .from('queues')
      .update({ is_active: false })
      .eq('id', selectedQueue.id);

    setSelectedQueue(null);
  }

  const queueUrl = selectedQueue
    ? `${window.location.origin}/?queue=${selectedQueue.id}`
    : '';

  const waitingCount = queueMembers.filter((m) => m.status === 'waiting').length;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-slate-900 mb-2">Cashier Dashboard</h1>
          <p className="text-slate-600">Manage your queues and serve customers efficiently</p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-1 space-y-6">
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
              <h2 className="text-lg font-semibold text-slate-900 mb-4 flex items-center gap-2">
                <Plus className="w-5 h-5" />
                Create New Queue
              </h2>
              <div className="space-y-3">
                <input
                  type="text"
                  placeholder="Queue name (e.g., Counter 1)"
                  value={queueName}
                  onChange={(e) => setQueueName(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && createQueue()}
                  className="w-full px-4 py-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"
                />
                <button
                  onClick={createQueue}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-3 rounded-lg transition flex items-center justify-center gap-2"
                >
                  <Plus className="w-5 h-5" />
                  Create Queue
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
              <h2 className="text-lg font-semibold text-slate-900 mb-4">Active Queues</h2>
              <div className="space-y-2">
                {queues.length === 0 ? (
                  <p className="text-slate-500 text-sm text-center py-4">No active queues</p>
                ) : (
                  queues.map((queue) => (
                    <button
                      key={queue.id}
                      onClick={() => {
                        setSelectedQueue(queue);
                        setShowQR(false);
                      }}
                      className={`w-full text-left px-4 py-3 rounded-lg transition ${
                        selectedQueue?.id === queue.id
                          ? 'bg-blue-50 border-2 border-blue-600 text-blue-900'
                          : 'bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <div className="font-medium">{queue.name}</div>
                      <div className="text-sm opacity-75">Serving: #{queue.current_serving}</div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="lg:col-span-2">
            {selectedQueue ? (
              <div className="space-y-6">
                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-2xl font-bold text-slate-900">{selectedQueue.name}</h2>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setShowQR(!showQR)}
                        className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition"
                      >
                        <QrCode className="w-5 h-5" />
                        {showQR ? 'Hide' : 'Show'} QR Code
                      </button>
                      <button
                        onClick={deleteQueue}
                        className="flex items-center gap-2 px-4 py-2 bg-red-100 hover:bg-red-200 text-red-700 rounded-lg transition"
                      >
                        <Trash2 className="w-5 h-5" />
                        Delete
                      </button>
                    </div>
                  </div>

                  {showQR && (
                    <div className="mb-6 p-6 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="flex flex-col items-center">
                        <QRCodeSVG value={queueUrl} size={200} level="H" />
                        <p className="mt-4 text-sm text-slate-600 text-center">
                          Scan to join queue
                        </p>
                        <p className="text-xs text-slate-500 mt-2 break-all max-w-xs text-center">
                          {queueUrl}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-4 mb-6">
                    <div className="bg-blue-50 rounded-lg p-4 border border-blue-200">
                      <div className="text-sm text-blue-600 font-medium mb-1">Now Serving</div>
                      <div className="text-2xl font-bold text-blue-900">
                        #{selectedQueue.current_serving}
                      </div>
                    </div>
                    <div className="bg-green-50 rounded-lg p-4 border border-green-200">
                      <div className="text-sm text-green-600 font-medium mb-1">Waiting</div>
                      <div className="text-2xl font-bold text-green-900">{waitingCount}</div>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-4 border border-slate-200">
                      <div className="text-sm text-slate-600 font-medium mb-1">Total</div>
                      <div className="text-2xl font-bold text-slate-900">
                        {queueMembers.length}
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={personArrived}
                    disabled={waitingCount === 0}
                    className="w-full bg-green-600 hover:bg-green-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold py-4 rounded-lg transition flex items-center justify-center gap-2 text-lg"
                  >
                    <CheckCircle className="w-6 h-6" />
                    Person Arrived / Serve Next
                  </button>
                </div>

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
                  <h3 className="text-lg font-semibold text-slate-900 mb-4 flex items-center gap-2">
                    <Users className="w-5 h-5" />
                    Queue ({queueMembers.length})
                  </h3>
                  <div className="space-y-2 max-h-96 overflow-y-auto">
                    {queueMembers.length === 0 ? (
                      <p className="text-slate-500 text-center py-8">No one in queue yet</p>
                    ) : (
                      queueMembers.map((member, index) => (
                        <div
                          key={member.id}
                          className={`flex items-center justify-between p-4 rounded-lg border ${
                            member.status === 'waiting'
                              ? index === 0
                                ? 'bg-amber-50 border-amber-200'
                                : 'bg-blue-50 border-blue-200'
                              : member.status === 'served'
                                ? 'bg-green-50 border-green-200 opacity-60'
                                : 'bg-slate-50 border-slate-200 opacity-60'
                          }`}
                        >
                          <div className="flex items-center gap-4">
                            <div className="text-2xl font-bold text-slate-700">
                              #{member.queue_number}
                            </div>
                            <div>
                              <div className="font-medium text-slate-900">
                                Customer {member.queue_number}
                              </div>
                              <div className="text-sm text-slate-600">
                                Joined {new Date(member.joined_at).toLocaleTimeString()}
                              </div>
                            </div>
                          </div>
                          <div>
                            <span
                              className={`px-3 py-1 rounded-full text-sm font-medium ${
                                member.status === 'waiting'
                                  ? index === 0
                                    ? 'bg-amber-100 text-amber-700'
                                    : 'bg-blue-100 text-blue-700'
                                  : member.status === 'served'
                                    ? 'bg-green-100 text-green-700'
                                    : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {index === 0 && member.status === 'waiting' ? 'NEXT UP' : member.status}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-12">
                <div className="text-center text-slate-500">
                  <Users className="w-16 h-16 mx-auto mb-4 opacity-50" />
                  <h3 className="text-xl font-semibold mb-2">No Queue Selected</h3>
                  <p>Create a new queue or select an existing one to get started</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
