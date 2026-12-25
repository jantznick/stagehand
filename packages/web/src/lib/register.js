// The findings register: words, colours and requests shared by its screens.
export const SEVERITIES = {
  CRITICAL: { label: 'Critical', style: 'bg-red-500/20 text-red-300 border-red-500/40' },
  HIGH: { label: 'High', style: 'bg-orange-500/20 text-orange-300 border-orange-500/40' },
  MEDIUM: { label: 'Medium', style: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30' },
  LOW: { label: 'Low', style: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  INFO: { label: 'Info', style: 'bg-gray-500/15 text-gray-300 border-gray-500/30' },
  UNKNOWN: { label: 'Unknown', style: 'bg-gray-500/15 text-gray-300 border-gray-500/30' },
};

export const VERDICTS = {
  untriaged: { label: 'Not judged yet', style: 'text-white' },
  fix: { label: 'Fix it', style: 'text-orange-300', hint: 'A real problem. Critical gets one day, high a week.' },
  'false-positive': { label: 'False alarm', style: 'text-gray-300', hint: 'The scanner is wrong.' },
  mitigated: { label: 'Covered another way', style: 'text-gray-300', hint: 'Real, but something else keeps it safe. Say what.' },
  'not-reachable': { label: 'Not reachable', style: 'text-gray-300', hint: 'The code is there but can\'t be used by anyone. Say how you know.' },
  'accepted-risk': { label: 'Risk accepted', style: 'text-gray-300', hint: 'Known, and we live with it.' },
};

export const verdictLabel = ({ verdict, waiting }) => (waiting ? 'Waiting for approval' : VERDICTS[verdict]?.label ?? verdict);
export const isSerious = (severity) => severity === 'CRITICAL' || severity === 'HIGH';
export const isLink = (value) => /^https?:\/\//i.test(value || '');

export async function request(url, { method = 'GET', body } = {}) {
  const response = await fetch(`/api/v1${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'That didn\'t work. Try again.'), { status: response.status });
  return data;
}

/** "2030-01-31" as a day in the reader's own way of writing. */
export const showDay = (day) => (day ? new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export function deadlineText(day) {
  const now = new Date();
  const days = Math.round((new Date(`${day}T12:00:00`) - new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)) / 86_400_000);
  if (days < 0) return days === -1 ? '1 day late' : `${-days} days late`;
  if (days === 0) return 'Due today';
  return days === 1 ? 'Due tomorrow' : `${days} days left`;
}
