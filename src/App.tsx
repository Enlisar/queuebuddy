import { useEffect, useState } from 'react';
import CashierDashboard from './components/CashierDashboard';
import UserQueue from './components/UserQueue';

function App() {
  const [queueId, setQueueId] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const queue = params.get('queue');
    setQueueId(queue);
  }, []);

  if (queueId) {
    return <UserQueue queueId={queueId} />;
  }

  return <CashierDashboard />;
}

export default App;
