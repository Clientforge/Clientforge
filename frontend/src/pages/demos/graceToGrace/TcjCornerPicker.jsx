import { TCJ_CORNER_LABELS, TCJ_CORNERS } from './g2gOfferTcjWizard';

/**
 * Top-down corner multi-select (TCJ FL/FR/RL/RR — left = driver side).
 * @param {{ value: string[], onChange: (next: string[]) => void, idPrefix: string, legend: string }} props
 */
export default function TcjCornerPicker({ value, onChange, idPrefix, legend }) {
  const selected = Array.isArray(value) ? value : [];

  const toggle = (corner) => {
    const next = selected.includes(corner)
      ? selected.filter((c) => c !== corner)
      : [...selected, corner];
    onChange(next);
  };

  return (
    <fieldset className="g2g-tcj-corners">
      <legend className="g2g-tcj-corners__legend">{legend}</legend>
      <p className="g2g-field-hint g2g-tcj-corners__hint">Left is the driver&apos;s side. Select every corner that applies.</p>
      <div className="g2g-tcj-corners__grid" role="group" aria-label={legend}>
        {TCJ_CORNERS.map((corner) => {
          const id = `${idPrefix}-${corner}`;
          const active = selected.includes(corner);
          return (
            <button
              key={corner}
              type="button"
              id={id}
              className={`g2g-tcj-corners__cell${active ? ' g2g-tcj-corners__cell--on' : ''}`}
              aria-pressed={active}
              onClick={() => toggle(corner)}
            >
              <span className="g2g-tcj-corners__code">{corner}</span>
              <span className="g2g-tcj-corners__name">{TCJ_CORNER_LABELS[corner]}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}