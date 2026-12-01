import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { VEHICLE_YEARS, VEHICLE_MAKES, MODELS_BY_MAKE } from './vehicleCatalog';
import { g2gLinkPath } from './g2gEmbedLink';

export default function G2GHeroVehicleForm({ embedSearch }) {
  const navigate = useNavigate();
  const [year, setYear] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');

  const models = useMemo(() => (make ? MODELS_BY_MAKE[make] || [] : []), [make]);

  const ymmComplete = Boolean(year && make && model);

  const handleYear = (value) => {
    setYear(value);
    setMake('');
    setModel('');
  };

  const handleMake = (value) => {
    setMake(value);
    setModel('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!ymmComplete) return;
    const path = g2gLinkPath('offer', embedSearch, { year, make, model });
    navigate(path);
  };

  return (
    <div className="g2g-hero-offer-card">
      <h2 className="g2g-hero-offer-card__title">Get your instant offer</h2>
      <form className="g2g-hero-offer-form" onSubmit={handleSubmit} noValidate>
        <HeroSelectField id="g2g-hero-year" label="Vehicle year" value={year} onChange={handleYear} disabled={false}>
          <option value="">Select vehicle year</option>
          {VEHICLE_YEARS.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </HeroSelectField>

        <HeroSelectField
          id="g2g-hero-make"
          label="Vehicle make"
          value={make}
          onChange={handleMake}
          disabled={!year}
        >
          <option value="">{year ? 'Select vehicle make' : 'Select year first'}</option>
          {VEHICLE_MAKES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </HeroSelectField>

        <HeroSelectField
          id="g2g-hero-model"
          label="Vehicle model"
          value={model}
          onChange={setModel}
          disabled={!make}
        >
          <option value="">{make ? 'Select vehicle model' : 'Select make first'}</option>
          {models.map((mo) => (
            <option key={mo} value={mo}>
              {mo}
            </option>
          ))}
        </HeroSelectField>

        <button type="submit" className="g2g-btn g2g-btn--primary g2g-hero-offer-form__submit" disabled={!ymmComplete}>
          Get My Offer →
        </button>
      </form>

      <div className="g2g-hero-offer-divider" role="separator">
        <span>OR</span>
      </div>

      <Link
        to={g2gLinkPath('offer', embedSearch, { start: 'vin' })}
        className="g2g-btn g2g-btn--ghost g2g-hero-offer-form__vin"
      >
        Enter VIN Instead
      </Link>

      <p className="g2g-hero-offer-foot">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="M12 3l8 4v6c0 5-3.5 9-8 10-4.5-1-8-5-8-10V7l8-4z"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
        Free offer · No obligation
      </p>
    </div>
  );
}

function HeroSelectField({ id, label, value, onChange, disabled, children }) {
  return (
    <div className="g2g-hero-offer-field">
      <label className="g2g-visually-hidden" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        name={id}
        className="g2g-hero-offer-select"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}