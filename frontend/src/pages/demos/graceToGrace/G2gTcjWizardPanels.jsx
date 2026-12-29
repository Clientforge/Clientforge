import TcjCornerPicker from './TcjCornerPicker';
import {
  TCJ_MECHANICAL,
  TCJ_MECHANICAL_OPTIONS,
  TCJ_MISSING_PARTS_OPTIONS,
  TCJ_TITLE_OPTIONS,
  TCJ_WHEELS,
  TCJ_WHEELS_OPTIONS,
  TCJ_WIZARD_STEP_IDS,
  tcjNeedsTireCorners,
  tcjNeedsLoosePanelCorners,
} from './g2gOfferTcjWizard';

function RadioList({ name, options, value, onChange, labelledBy }) {
  return (
    <div className="g2g-radio-list" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <label key={o.id} className="g2g-radio-option">
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={value === o.id}
            onChange={() => onChange(o.id)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

function YesNoSegment({ groupId, label, value, onChange, yesLabel = 'Yes', noLabel = 'No' }) {
  return (
    <div className="g2g-damage-row">
      <span className="g2g-damage-label" id={`${groupId}-label`}>
        {label}
      </span>
      <div className="g2g-segment g2g-segment--wide" role="group" aria-labelledby={`${groupId}-label`}>
        <button
          type="button"
          className={value === 'yes' ? 'g2g-segment--active' : ''}
          onClick={() => onChange('yes')}
        >
          {yesLabel}
        </button>
        <button
          type="button"
          className={value === 'no' ? 'g2g-segment--active' : ''}
          onClick={() => onChange('no')}
        >
          {noLabel}
        </button>
      </div>
    </div>
  );
}

function BinarySegment({ groupId, label, value, onChange, leftValue, rightValue, leftLabel, rightLabel }) {
  return (
    <div className="g2g-damage-row">
      <span className="g2g-damage-label" id={`${groupId}-label`}>
        {label}
      </span>
      <div className="g2g-segment g2g-segment--wide" role="group" aria-labelledby={`${groupId}-label`}>
        <button
          type="button"
          className={value === leftValue ? 'g2g-segment--active' : ''}
          onClick={() => onChange(leftValue)}
        >
          {leftLabel}
        </button>
        <button
          type="button"
          className={value === rightValue ? 'g2g-segment--active' : ''}
          onClick={() => onChange(rightValue)}
        >
          {rightLabel}
        </button>
      </div>
    </div>
  );
}

/** Lab TCJ-aligned wizard step bodies (when stepId matches TCJ_WIZARD_STEP_IDS). */
export default function G2gTcjWizardPanels({ stepId, tcj, setTcj }) {
  const set = (patch) => setTcj((prev) => ({ ...prev, ...patch }));

  switch (stepId) {
    case TCJ_WIZARD_STEP_IDS.title:
      return (
        <>
          <div className="g2g-flow-block-title">Title &amp; ownership</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            These match The Clunker Junker&apos;s title question — your offer is sent with the same answers.
          </p>
          <div className="g2g-field">
            <span className="g2g-toggle-label" id="g2g-tcj-title-label">
              What kind of title do you have?
            </span>
            <RadioList
              name="tcjTitle"
              labelledBy="g2g-tcj-title-label"
              options={TCJ_TITLE_OPTIONS}
              value={tcj.title}
              onChange={(title) => set({ title })}
            />
          </div>
        </>
      );

    case TCJ_WIZARD_STEP_IDS.wheels:
      return (
        <>
          <div className="g2g-flow-block-title">Wheels &amp; tires</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            Are all four wheels on the car, and do the tires hold air?
          </p>
          <div className="g2g-field">
            <span className="g2g-visually-hidden" id="g2g-tcj-wheels-label">
              Wheel and tire condition
            </span>
            <RadioList
              name="tcjWheels"
              labelledBy="g2g-tcj-wheels-label"
              options={TCJ_WHEELS_OPTIONS}
              value={tcj.wheels}
              onChange={(wheels) => {
                const patch = { wheels };
                if (!tcjNeedsTireCorners(wheels)) patch.tireCorners = [];
                set(patch);
              }}
            />
          </div>
          {tcjNeedsTireCorners(tcj.wheels) ? (
            <TcjCornerPicker
              idPrefix="g2g-tcj-tire"
              legend="Which corners have flat tires or missing wheels?"
              value={tcj.tireCorners}
              onChange={(tireCorners) => set({ tireCorners })}
            />
          ) : null}
        </>
      );

    case TCJ_WIZARD_STEP_IDS.mechanical:
      return (
        <>
          <div className="g2g-flow-block-title">Mechanical condition</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            Does the car start, and can it be driven safely on the highway?
          </p>
          <div className="g2g-field">
            <span className="g2g-visually-hidden" id="g2g-tcj-mech-label">
              Mechanical condition
            </span>
            <RadioList
              name="tcjMechanical"
              labelledBy="g2g-tcj-mech-label"
              options={TCJ_MECHANICAL_OPTIONS}
              value={tcj.mechanical}
              onChange={(mechanical) => {
                const patch = { mechanical };
                if (mechanical !== TCJ_MECHANICAL.dead) {
                  patch.keys = null;
                  patch.missingParts = null;
                }
                set(patch);
              }}
            />
          </div>
          {tcj.mechanical === TCJ_MECHANICAL.dead ? (
            <>
              <YesNoSegment
                groupId="g2g-tcj-keys"
                label="Do you have the keys?"
                value={tcj.keys}
                onChange={(keys) => set({ keys })}
                yesLabel="Yes, I have the keys"
                noLabel="No keys"
              />
              <div className="g2g-field g2g-mt">
                <span className="g2g-toggle-label" id="g2g-tcj-missing-label">
                  Is anything missing under the hood?
                </span>
                <RadioList
                  name="tcjMissingParts"
                  labelledBy="g2g-tcj-missing-label"
                  options={TCJ_MISSING_PARTS_OPTIONS}
                  value={tcj.missingParts}
                  onChange={(missingParts) => set({ missingParts })}
                />
              </div>
            </>
          ) : null}
        </>
      );

    case TCJ_WIZARD_STEP_IDS.bodyDamage:
      return (
        <>
          <div className="g2g-flow-block-title">Exterior damage</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            Is there body damage larger than a baseball (about 3 inches), including major rust or paint damage?
          </p>
          <BinarySegment
            groupId="g2g-tcj-body"
            label="Exterior damage"
            value={tcj.bodyDamage}
            onChange={(bodyDamage) => {
              const patch = { bodyDamage };
              if (bodyDamage !== 'damaged') patch.bodyDamageCorners = [];
              set(patch);
            }}
            leftValue="none"
            rightValue="damaged"
            leftLabel="No damage larger than a baseball"
            rightLabel="Dents, rust, or damage larger than a baseball"
          />
          {tcj.bodyDamage === 'damaged' ? (
            <TcjCornerPicker
              idPrefix="g2g-tcj-body"
              legend="Where is the exterior damage?"
              value={tcj.bodyDamageCorners}
              onChange={(bodyDamageCorners) => set({ bodyDamageCorners })}
            />
          ) : null}
        </>
      );

    case TCJ_WIZARD_STEP_IDS.panels:
      return (
        <>
          <div className="g2g-flow-block-title">Body panels</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            Are bumpers, doors, hood, and other panels fully attached?
          </p>
          <BinarySegment
            groupId="g2g-tcj-panels"
            label="Body panels"
            value={tcj.panels}
            onChange={(panels) => {
              const patch = { panels };
              if (!tcjNeedsLoosePanelCorners(panels)) patch.loosePanelCorners = [];
              set(patch);
            }}
            leftValue="attached"
            rightValue="loose"
            leftLabel="All panels attached securely"
            rightLabel="Hanging, loose, or missing panels"
          />
          {tcjNeedsLoosePanelCorners(tcj.panels) ? (
            <TcjCornerPicker
              idPrefix="g2g-tcj-panel"
              legend="Where are panels loose or missing?"
              value={tcj.loosePanelCorners}
              onChange={(loosePanelCorners) => set({ loosePanelCorners })}
            />
          ) : null}
        </>
      );

    case TCJ_WIZARD_STEP_IDS.glass:
      return (
        <>
          <div className="g2g-flow-block-title">Lights, mirrors &amp; windows</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            Are any windows, mirrors, headlights, or taillights cracked or missing?
          </p>
          <BinarySegment
            groupId="g2g-tcj-glass"
            label="Glass, lights & mirrors"
            value={tcj.glass}
            onChange={(glass) => {
              const patch = { glass };
              if (glass !== 'damaged') patch.glassCorners = [];
              set(patch);
            }}
            leftValue="intact"
            rightValue="damaged"
            leftLabel="Nothing cracked or missing"
            rightLabel="Cracked or missing glass, lights, or mirrors"
          />
          {tcj.glass === 'damaged' ? (
            <TcjCornerPicker
              idPrefix="g2g-tcj-glass"
              legend="Where is the damage?"
              value={tcj.glassCorners}
              onChange={(glassCorners) => set({ glassCorners })}
            />
          ) : null}
        </>
      );

    case TCJ_WIZARD_STEP_IDS.finalDetails:
      return (
        <>
          <div className="g2g-flow-block-title">Final details</div>
          <p className="g2g-flow-block-lead g2g-wizard-step__lead">
            Check anything that applies. These match The Clunker Junker&apos;s last condition screen.
          </p>
          <BinarySegment
            groupId="g2g-tcj-interior"
            label="Interior"
            value={tcj.interior}
            onChange={(interior) => set({ interior })}
            leftValue="intact"
            rightValue="damaged"
            leftLabel="Interior intact"
            rightLabel="Damaged or missing interior parts (incl. deployed airbags)"
          />
          <BinarySegment
            groupId="g2g-tcj-flood"
            label="Water or fire"
            value={tcj.floodFire}
            onChange={(floodFire) => set({ floodFire })}
            leftValue="no"
            rightValue="yes"
            leftLabel="No flood or fire damage"
            rightLabel="Flood, fire, or water damage"
          />
          <BinarySegment
            groupId="g2g-tcj-cat"
            label="Catalytic converter"
            value={tcj.converter}
            onChange={(converter) => set({ converter })}
            leftValue="present"
            rightValue="missing"
            leftLabel="Original converter present"
            rightLabel="Missing or replaced converter"
          />
          <button
            type="button"
            className="g2g-link-btn g2g-mt"
            onClick={() => set({
              interior: 'intact',
              floodFire: 'no',
              converter: 'present',
            })}
          >
            None of the above apply
          </button>
          <div className="g2g-field g2g-mt">
            <label htmlFor="g2g-tcj-comments">Anything else we should know? (optional)</label>
            <textarea
              id="g2g-tcj-comments"
              name="tcjComments"
              className="g2g-textarea"
              rows={3}
              maxLength={2000}
              placeholder="Missing parts, where the car is parked, etc."
              value={tcj.comments}
              onChange={(e) => set({ comments: e.target.value })}
            />
          </div>
        </>
      );

    default:
      return null;
  }
}