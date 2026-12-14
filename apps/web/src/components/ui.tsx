import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { t } from '../copy.js';
import type { OverlayId } from '../types.js';

interface LayoutProps {
  title: string;
  children: ComponentChildren;
  onBack?: (() => void) | undefined;
  onOverlay?: ((id: OverlayId) => void) | undefined;
  /** Key that changes when the screen changes, to move focus to the heading. */
  screenKey: string;
}

/** Every screen: back, heading (focused on change), content, footer links (brief 4.1, 9.5). */
export function Layout({ title, children, onBack, onOverlay, screenKey }: LayoutProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [screenKey]);
  return (
    <div class="screen">
      <header class="screen__top">
        {onBack && (
          <button type="button" class="link-button" onClick={onBack}>
            {t('common.back')}
          </button>
        )}
      </header>
      <main class="screen__main">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {children}
      </main>
      {onOverlay && (
        <footer class="screen__footer">
          <nav aria-label={t('appName')}>
            <button type="button" class="link-button" onClick={() => onOverlay('approach')}>
              {t('footer.approach')}
            </button>
            <button type="button" class="link-button" onClick={() => onOverlay('support')}>
              {t('footer.support')}
            </button>
            <button type="button" class="link-button" onClick={() => onOverlay('notMedical')}>
              {t('footer.notMedical')}
            </button>
          </nav>
        </footer>
      )}
    </div>
  );
}

export interface Option {
  id: string;
  label: string;
}

/** Single choice, drawn as chips. Native radios keep keyboard and screen-reader support. */
export function ChoiceGroup(props: {
  legend: string;
  name: string;
  options: Option[];
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  return (
    <fieldset class="group">
      <legend>{props.legend}</legend>
      <div class="chips">
        {props.options.map((o) => (
          <label class="chip" key={o.id}>
            <input
              type="radio"
              name={props.name}
              value={o.id}
              checked={props.value === o.id}
              onChange={() => props.onChange(o.id)}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Multi choice, drawn as chips. */
export function CheckGroup(props: {
  legend: string;
  options: Option[];
  values: string[];
  onToggle: (id: string) => void;
  /** Rendered under a ticked option (screen 10 outcome). */
  under?: (id: string) => ComponentChildren;
}) {
  return (
    <fieldset class="group">
      <legend>{props.legend}</legend>
      <div class="chips chips--stack">
        {props.options.map((o) => (
          <div key={o.id}>
            <label class="chip">
              <input type="checkbox" checked={props.values.includes(o.id)} onChange={() => props.onToggle(o.id)} />
              <span>{o.label}</span>
            </label>
            {props.values.includes(o.id) && props.under?.(o.id)}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function PrimaryButton(props: { onClick: () => void; disabled?: boolean; busy?: boolean; children: ComponentChildren }) {
  return (
    <button
      type="button"
      class="primary"
      onClick={props.onClick}
      disabled={props.disabled || props.busy}
      aria-busy={props.busy ? 'true' : undefined}
    >
      {props.children}
    </button>
  );
}

export function ErrorNote(props: { message: string | null }) {
  if (!props.message) return null;
  return (
    <p class="error" role="alert">
      {props.message}
    </p>
  );
}
