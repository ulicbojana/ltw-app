import { useEffect, useState } from 'preact/hooks';
import { ApiError, httpApi, type Api } from './api.js';
import { track } from './analytics.js';
import { t } from './copy.js';
import { canContinue, emptyDraft, goBack, goForward, topicOfScreen } from './flow.js';
import { clearDraft, loadDraft, saveDraft } from './storage.js';
import type { OverlayId, ScoreResponse, SnapshotDraft } from './types.js';
import { ErrorNote, Layout, PrimaryButton } from './components/ui.js';
import * as S from './screens/snapshot.js';
import { Crisis, Exit, Support } from './screens/safety.js';
import { Result } from './screens/result.js';

export interface AppProps {
  api?: Api;
  storage?: Storage;
}

function errorText(err: unknown): string {
  return err instanceof ApiError && err.kind === 'offline' ? t('common.offline') : t('common.serverError');
}

export function App({ api = httpApi(), storage = localStorage }: AppProps) {
  const [draft, setDraft] = useState<SnapshotDraft>(() => loadDraft(storage));
  const [overlay, setOverlay] = useState<OverlayId | null>(null);
  const [exitType, setExitType] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScoreResponse | null>(null);

  // Keep progress on the phone once she has started (brief 4.1). Never after an exit.
  useEffect(() => {
    if (exitType === null && draft.history.length > 0) saveDraft(draft, storage);
  }, [draft, exitType, storage]);

  // Phone back button: close an overlay first, otherwise go back one screen.
  useEffect(() => {
    const onPop = () => {
      if (overlay) return setOverlay(null);
      setError(null);
      setResult(null);
      setDraft((d) => goBack(d));
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, [overlay]);

  const update = (patch: Partial<SnapshotDraft>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const forward = (d: SnapshotDraft) => {
    history.pushState(null, '');
    setDraft(goForward(d));
  };

  const openOverlay = (id: OverlayId) => {
    history.pushState(null, '');
    setOverlay(id);
  };

  /** Exit routes: clear every local answer, log only exit_shown with its type (CLAUDE.md rule 9). */
  const exit = (type: string) => {
    clearDraft(storage);
    setDraft(emptyDraft());
    setResult(null);
    setExitType(type);
    track({ name: 'exit_shown', type });
  };

  const restart = () => {
    setExitType(null);
    setDraft(emptyDraft());
  };

  /** Runs a server call; network problems show a retry message and keep her on the screen. */
  const withServer = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const onContinue = () => {
    if (!canContinue(draft)) {
      setError(t('common.required'));
      return;
    }
    const topic = topicOfScreen(draft.screen);
    switch (draft.screen) {
      case 'consent':
        return withServer(async () => {
          const r = await api.entry({ age: draft.age! });
          if (r.exit) return exit(r.exit);
          forward({ ...draft, consentTextVersion: t('consent.textVersion') });
        });
      case 'safetyCheck':
        if (draft.safetyNone) return forward(draft);
        return withServer(async () => {
          const r = await api.entry({ safetyItems: draft.safetyItems });
          if (r.exit) return exit(r.exit);
          // The server found no exit for ticked items: not expected with valid rules.
          throw new ApiError('server', 'no exit for ticked items');
        });
      case 'safetyQuestion':
        if (draft.safetyAnswer === 'yes') {
          // Crisis screen first; personalisation stops for this session (brief 8.2).
          forward({ ...draft, personalisationStoppedThisSession: true });
          return openOverlay('crisis');
        }
        return forward(draft);
      case 'tried':
        return withServer(async () => {
          const r = await api.checks({ chosenTopic: draft.chosenTopic!, answers: draft.answers });
          if (r.askQuietPlace === null) throw new ApiError('server', 'quiet place undecided');
          forward({
            ...draft,
            askQuietPlace: r.askQuietPlace,
            quietPlace: r.askQuietPlace ? draft.quietPlace : undefined,
          });
        });
    }
    if (topic === 'mood') {
      return withServer(async () => {
        const r = await api.checks({ chosenTopic: draft.chosenTopic!, answers: draft.answers });
        const show = r.safety.showSafetyQuestion;
        if (show === null) throw new ApiError('server', '6a undecided');
        forward({ ...draft, showSafetyQuestion: show, safetyAnswer: show ? draft.safetyAnswer : undefined });
      });
    }
    forward(draft);
  };

  // Result: compute on the server, nothing stored (brief 9.4).
  const loadResult = () =>
    withServer(async () => {
      setResult(
        await api.score({ chosenTopic: draft.chosenTopic!, answers: draft.answers, roles: draft.roles }),
      );
    });
  useEffect(() => {
    if (draft.screen === 'result' && !result && !exitType) void loadResult();
  }, [draft.screen]);

  // Overlays and exits come before the flow.
  if (overlay) {
    const close = () => history.back();
    if (overlay === 'crisis') {
      return (
        <Layout title={t('crisis.title')} screenKey="crisis">
          <Crisis onClose={close} />
        </Layout>
      );
    }
    return (
      <Layout title={t(`${overlay}.title`)} screenKey={overlay} onBack={close}>
        {overlay === 'support' ? <Support /> : <p>{t(`${overlay}.body`)}</p>}
      </Layout>
    );
  }

  if (exitType) {
    return (
      <Layout title={t(`exit.${exitType}.title`)} screenKey={`exit-${exitType}`} onOverlay={openOverlay}>
        <Exit type={exitType} onRestart={restart} />
      </Layout>
    );
  }

  const props = { draft, update };
  const topic = topicOfScreen(draft.screen);
  const back =
    draft.history.length > 0
      ? () => {
          setError(null);
          setResult(null);
          setDraft(goBack(draft));
        }
      : undefined;

  let title: string;
  let body;
  switch (draft.screen) {
    case 'welcome':
      title = t('welcome.title');
      body = <S.Welcome />;
      break;
    case 'consent':
      title = t('consent.title');
      body = <S.Consent {...props} onPrivacy={() => openOverlay('privacy')} />;
      break;
    case 'safetyCheck':
      title = t('safetyCheck.title');
      body = <S.SafetyCheck {...props} />;
      break;
    case 'topic':
      title = t('topic.title');
      body = <S.Topic {...props} />;
      break;
    case 'safetyQuestion':
      title = t('safetyQuestion.title');
      body = <S.SafetyQuestion {...props} />;
      break;
    case 'aboutYou':
      title = t('aboutYou.title');
      body = <S.AboutYou {...props} />;
      break;
    case 'medicines':
      title = t('medicines.title');
      body = <S.Medicines {...props} />;
      break;
    case 'tried':
      title = t('tried.title');
      body = <S.Tried {...props} />;
      break;
    case 'fitsLife':
      title = t('fitsLife.title');
      body = <S.FitsLife {...props} />;
      break;
    case 'result':
      title = t('result.title');
      body = result ? (
        <Result result={result} draft={draft} onSupport={() => openOverlay('support')} />
      ) : (
        <>
          {busy && <p aria-live="polite">{t('result.loading')}</p>}
          <ErrorNote message={error} />
          {error && <PrimaryButton onClick={loadResult}>{t('common.retry')}</PrimaryButton>}
        </>
      );
      break;
    default:
      title = t(`snapshot.topics.${topic}`);
      body = <S.Statements {...props} topic={topic!} />;
  }

  return (
    <Layout title={title} screenKey={draft.screen} onBack={back} onOverlay={openOverlay}>
      {body}
      {draft.screen !== 'result' && (
        <div class="actions">
          <ErrorNote message={error} />
          <PrimaryButton onClick={onContinue} busy={busy}>
            {draft.screen === 'welcome' ? t('welcome.start') : t('common.continue')}
          </PrimaryButton>
        </div>
      )}
    </Layout>
  );
}
