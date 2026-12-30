import { useState } from 'react';
import { BookOpen, ExternalLink, GraduationCap, Link2, RefreshCw, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { Badge, ErrorState, Skeleton, useAsync, useToast } from '../components/ui';

interface StudyGoalSummary {
  id: string;
  title: string;
  description: string;
  category: string;
  deadline: string | null;
  studyOsGoalUuid: string;
}

interface StudyOsStatusResponse {
  health: {
    online: boolean;
    baseUrl: string;
    embedPath: string;
    detail: string;
  };
  studyOsUserUuid: string;
  studyGoals: StudyGoalSummary[];
}

export default function StudyOS() {
  const { push } = useToast();
  const [iframeSrc, setIframeSrc] = useState('/study/index.html');
  const [activatingId, setActivatingId] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => api.get<StudyOsStatusResponse>('/studyos/status'),
    [],
  );

  async function activateGoal(goal: StudyGoalSummary) {
    setActivatingId(goal.id);
    try {
      const res = await api.post<{
        ok: boolean;
        workspaceUrl: string;
        activation: { status: string; message: string };
      }>(`/studyos/goals/${goal.id}/activate`);
      setIframeSrc(res.workspaceUrl);
      push(res.activation.message || `Linked "${goal.title}" with StudyOS`);
    } catch (err) {
      push(
        err instanceof ApiError
          ? err.message
          : 'StudyOS backend is offline — start StudyOS on port 8081 to sync workspaces.',
        'error',
      );
    } finally {
      setActivatingId(null);
    }
  }

  return (
    <div className="product-page flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <GraduationCap size={22} style={{ color: 'var(--accent)' }} />
            <h1 className="text-2xl font-semibold" style={{ color: 'var(--text)' }}>
              StudyOS Learning Engine
            </h1>
            {data && (
              <Badge tone={data.health.online ? 'success' : 'neutral'}>
                {data.health.online ? 'Spring Boot Engine Online' : 'Mounted UI (Engine Offline)'}
              </Badge>
            )}
          </div>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            Unified OneUp + StudyOS workspace — OneUp owns your goals, streaks, and social challenges; StudyOS owns course ingestion, pgvector RAG, mastery tracking, and adaptive tutoring.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-ghost px-3.5 py-2 text-sm flex items-center gap-1.5"
            onClick={reload}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <a
            href={iframeSrc}
            target="_blank"
            rel="noreferrer"
            className="btn-primary px-4 py-2 text-sm flex items-center gap-1.5"
          >
            Open Fullscreen
            <ExternalLink size={15} />
          </a>
        </div>
      </div>

      {loading && <Skeleton height={96} radius={12} />}
      {error && <ErrorState message={error} onRetry={reload} />}

      {data && (
        <section className="card p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen size={17} style={{ color: 'var(--accent)' }} />
              <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                Linked OneUp Study Goals ({data.studyGoals.length})
              </h2>
            </div>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {data.health.detail}
            </span>
          </div>

          {data.studyGoals.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 py-2">
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                No active <strong>Study</strong> goals yet. Create a Study goal in OneUp to link it directly to a StudyOS workspace.
              </p>
              <Link to="/app/goals/new" className="btn-ghost px-3.5 py-2 text-xs flex items-center gap-1.5">
                <Sparkles size={14} />
                Create Study Goal
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.studyGoals.map((goal) => (
                <div
                  key={goal.id}
                  className="p-3.5 rounded-xl flex flex-col justify-between gap-3"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--hairline)' }}
                >
                  <div>
                    <div className="font-medium text-sm" style={{ color: 'var(--text)' }}>
                      {goal.title}
                    </div>
                    {goal.description && (
                      <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--text-muted)' }}>
                        {goal.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      to={`/app/goals/${goal.id}`}
                      className="text-xs underline"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Goal detail
                    </Link>
                    <button
                      type="button"
                      disabled={activatingId === goal.id}
                      onClick={() => activateGoal(goal)}
                      className="btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5"
                    >
                      <Link2 size={13} />
                      {activatingId === goal.id ? 'Linking…' : 'Open in StudyOS'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section
        className="card overflow-hidden flex flex-col"
        style={{ minHeight: '72vh', border: '1px solid var(--hairline)' }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between text-xs"
          style={{ background: 'var(--surface-2)', borderBottom: '1px solid var(--hairline)', color: 'var(--text-muted)' }}
        >
          <span>Embedded StudyOS Workspace — same-origin mount ({iframeSrc})</span>
          <span>API proxy: /study-api → StudyOS Spring Boot (:8081)</span>
        </div>
        <iframe
          title="StudyOS Workspace"
          src={iframeSrc}
          className="w-full flex-1 border-0"
          style={{ minHeight: '68vh', background: '#0f1117' }}
        />
      </section>
    </div>
  );
}
