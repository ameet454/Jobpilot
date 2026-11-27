import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useStore } from '../lib/store.jsx';
import { EXERCISES, EXERCISE_BY_ID, headLabel, headRole, MUSCLES, videoSearchUrl } from '../data/exercises.js';
import {
  buildSession, isRecord, lastPerformance, LEVELS, nextPlanDay, personalRecords, PLANS, planDays, sessionStats, SET_TYPES, suggestNext,
} from '../lib/workout.js';
import { dateKey, shortDay } from '../lib/dates.js';
import { FORM_CHECK_IDS } from '../data/formcheckIds.js';
import ExerciseFigure, { FigureSvg, MUSCLE_COLOR } from './ExerciseFigure.jsx';
import BodyMap from './BodyMap.jsx';
import { Card, Segmented, Sheet, fmt } from './ui.jsx';
import {
  Camera, Check, ChevronDown, ChevronRight, Clock, Dumbbell, Gauge, PlayCircle, Target, TrendingUp, Trophy, Wind, X,
} from 'lucide-react';

// The 3-D trainer pulls in WebGL code, so it loads only when an exercise is opened.
const Exercise3D = lazy(() => import('./Exercise3D.jsx'));
// The camera form check carries the pose model, so it loads only when its button is tapped.
const FormCheck = lazy(() => import('./FormCheck.jsx'));

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`;
const repsLabel = (ex, [lo, hi]) => (ex.unit === 'time' ? `${lo}–${hi} s` : `${lo}–${hi} reps`);

function Thumb({ ex }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className="thumb">
      {broken
        ? <FigureSvg ex={ex} t={ex.lift === 'AB' ? 1 : 0.85} compact />
        : <img src={`${import.meta.env.BASE_URL}thumbs/${ex.id}.webp`} alt="" loading="lazy" width="240" height="180" onError={() => setBroken(true)} />}
    </div>
  );
}

/** Picture card: a large atlas figure with the exercise number and dose on top, like a workout poster. */
function Tile({ ex, num, dose, sub, onOpen }) {
  const [broken, setBroken] = useState(false);
  return (
    <li className="tile">
      <button type="button" onClick={() => onOpen(ex.id)} aria-label={`${num ? `${num}. ` : ''}${ex.name}${dose ? `, ${dose}` : ''}`}>
        <span className="tile-art">
          {broken
            ? <FigureSvg ex={ex} t={ex.lift === 'AB' ? 1 : 0.85} compact />
            : <img src={`${import.meta.env.BASE_URL}thumbs/${ex.id}.webp`} alt="" loading="lazy" width="480" height="360" onError={() => setBroken(true)} />}
          {dose && <span className="tile-dose">{dose}</span>}
          {num && <span className="tile-num">{num}</span>}
        </span>
        <span className="tile-body">
          <b>{ex.name}</b>
          {sub && <span className="muted small">{sub}</span>}
          <span className="tile-muscle"><i />{headLabel(ex.focus[0])}</span>
        </span>
      </button>
    </li>
  );
}
const doseLabel = (ex, item) => `${item.sets}×${item.reps[0] === item.reps[1] ? item.reps[0] : `${item.reps[0]}–${item.reps[1]}`}${ex.unit === 'time' ? 's' : ''}`;

/** Target and helping muscles as two plain lines, keyed to the colours on the figure. */
function MuscleLines({ ex }) {
  return (
    <div className="mlines">
      <p><i style={{ background: MUSCLE_COLOR.primary }} /><b>Target</b>{ex.focus.map(headLabel).join(', ')}</p>
      {ex.helpers.length > 0 && <p><i style={{ background: MUSCLE_COLOR.secondary }} /><b>Helping</b>{ex.helpers.map(headLabel).join(', ')}</p>}
    </div>
  );
}

/** Main kit for a day, from the exercises' equipment text: "Barbell, Dumbbells, Cable". */
const KIT = [['Barbell', /barbell|ez bar/i], ['Dumbbells', /dumbbell/i], ['Cable', /cable/i], ['Machine', /machine|press machine|leg press|smith/i], ['Pull-up bar', /pull-up bar|bar$/i], ['Bodyweight', /bodyweight/i]];
function dayKit(exercises) {
  const all = exercises.map((e) => EXERCISE_BY_ID[e.id].equipment).join(' | ');
  return KIT.filter(([, re]) => re.test(all)).map(([k]) => k).slice(0, 3).join(', ');
}
const dayMinutes = (exercises) => Math.round(exercises.reduce((a, e) => a + e.sets * (45 + e.rest), 0) / 60 / 5) * 5;

/* ── Exercise detail: animation + where to feel it + how to ─────────── */
export function ExerciseSheet({ id, onClose, onOpen }) {
  const { state } = useStore();
  const ex = id && EXERCISE_BY_ID[id];
  const pr = ex ? personalRecords(state.workouts)[ex.id] : null;
  const last = ex ? lastPerformance(state.workouts, ex.id, '9999-12-31') : null;
  const [checking, setChecking] = useState(false);
  useEffect(() => setChecking(false), [id]);
  return (
    <Sheet open={!!ex} onClose={onClose} title={ex?.name || ''} wide>
      {ex && (
        <div className="stack ex-detail">
          {/* Pause the 3-D trainer while the camera runs: phones cannot drive both smoothly. */}
          {checking ? <ExerciseFigure ex={ex} /> : (
            <Suspense fallback={<div className="v-stage v-fallback"><div className="v-loading"><span className="spinner" />Loading 3-D coach…</div></div>}>
              <Exercise3D key={ex.id} ex={ex} />
            </Suspense>
          )}
          <div className="ex-facts">
            <span><Dumbbell size={15} />{cap(ex.equipment)}</span>
            <span><Gauge size={15} />{cap(ex.level)}</span>
            <span><Clock size={15} />{ex.tempo.lift}s up · {ex.tempo.lower}s down</span>
          </div>
          <div className="feel">
            <Target size={20} aria-hidden="true" />
            <div><b>Where you should feel it</b><p>{ex.feel}</p></div>
          </div>
          {FORM_CHECK_IDS.includes(ex.id) && (
            <>
              <button type="button" className="btn dark block" onClick={() => setChecking(true)}><Camera size={18} />Check my form with the camera</button>
              {checking && (
                <Suspense fallback={<div className="fc-loading muted small center">Opening the camera coach…</div>}>
                  <FormCheck ex={ex} onClose={() => setChecking(false)} />
                </Suspense>
              )}
            </>
          )}
          <Card title="Muscles worked">
            <BodyMap roles={(k) => headRole(ex, k)} />
            <MuscleLines ex={ex} />
          </Card>
          <Card title="How to do it">
            <ol className="steps">{ex.steps.map((s2) => <li key={s2}>{s2}</li>)}</ol>
            <div className="ex-notes">
              <p><Wind size={16} aria-hidden="true" /><span><b>Breathing</b>{ex.breathe}</span></p>
              <p><Clock size={16} aria-hidden="true" /><span><b>Tempo</b>{ex.tempo.lift}s lift · {ex.tempo.squeeze}s squeeze · {ex.tempo.lower}s lower. The 3-D coach moves at this speed.</span></p>
            </div>
          </Card>
          <Card title="Common mistakes">
            <ul className="mistakes">{ex.mistakes.map((m) => <li key={m}><X size={15} aria-hidden="true" />{m}</li>)}</ul>
          </Card>
          {(pr || last) && (
            <Card title="Your numbers">
              <div className="kv-grid">
                {pr && <div className="kv"><span>Best {ex.unit === 'time' ? 'hold' : 'est. 1-rep max'}</span><b>{ex.unit === 'time' ? `${pr.reps} s` : `${fmt(pr.value, 1)} kg`}</b><span>{pr.kg ? `${pr.kg} kg × ${pr.reps}` : ''} · {shortDay(pr.date)}</span></div>}
                {last && <div className="kv"><span>Last session · {shortDay(last.date)}</span><b>{last.sets.map((x) => (x.kg ? `${x.kg}×${x.reps}` : `${x.reps}`)).join(', ')}</b></div>}
              </div>
            </Card>
          )}
          {ex.alts.length > 0 && (
            <Card title="Alternatives">
              <ul className="ex-list">
                {ex.alts.map((a2) => {
                  const alt = EXERCISE_BY_ID[a2];
                  return (
                    <li key={a2}>
                      <button type="button" onClick={() => onOpen(a2)}>
                        <Thumb ex={alt} />
                        <span className="grow"><b>{alt.name}</b><span className="muted small">{alt.equipment}</span></span>
                        <ChevronRight size={18} className="chev" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
          <a className="btn block" href={videoSearchUrl(ex)} target="_blank" rel="noopener noreferrer"><PlayCircle size={18} />Compare form videos on YouTube</a>
          <p className="muted small center">General guidance, not medical advice. Stop if you feel sharp pain, and ask a trainer to check your form in person.</p>
        </div>
      )}
    </Sheet>
  );
}

/* ── 5-day plan ─────────────────────────────────────────────────────── */
function PlanView({ date, onStart, onOpen }) {
  const { state, dispatch } = useStore();
  const days = planDays(state.gym);
  const next = nextPlanDay(state.workouts, days, date);
  const [open, setOpen] = useState(next.id);
  const plan = PLANS[state.gym.plan] || PLANS.ppl;
  const lastWeek = (() => { const t = new Date(`${date}T12:00:00`); t.setDate(t.getDate() - 7); return dateKey(t); })();
  return (
    <div className="stack">
      <Card title="Your 5-day plan">
        <Segmented small value={state.gym.plan} onChange={(v) => dispatch({ type: 'GYM_SETTINGS', patch: { plan: v } })}
          options={[{ value: 'ppl', label: 'Push/Pull/Legs + U/L' }, { value: 'bro', label: 'Body-part split' }]} />
        <p className="muted small">{plan.blurb}</p>
        <label className="field">
          <span>Your level</span>
          <select value={state.gym.level} onChange={(e) => dispatch({ type: 'GYM_SETTINGS', patch: { level: e.target.value } })}>
            {Object.entries(LEVELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <p className="muted small">Train Mon–Fri and rest at the weekend, or do the days in order with a rest day whenever you need one. The app always starts the next day in the cycle.</p>
      </Card>

      {days.map((d, i) => {
        const isNext = d.id === next.id;
        // Finished in the last 7 days: show a tick instead of leaving the day looking untouched.
        const doneOn = Object.entries(state.workouts).filter(([k, w]) => w.dayId === d.id && w.finishedAt && k <= date && k > lastWeek).map(([k]) => k).sort().pop();
        return (
          <section key={d.id} className={`card day ${isNext ? 'next' : ''} ${doneOn ? 'done' : ''}`}>
            <button type="button" className="day-head" onClick={() => setOpen(open === d.id ? null : d.id)} aria-expanded={open === d.id}>
              <span className="day-num">{doneOn ? <Check size={20} strokeWidth={3} aria-label="Done" /> : <>Day {i + 1}<small>{WEEK[i]}</small></>}</span>
              <span className="grow">
                <b>{d.name}</b>
                <span className="muted small">{d.focus}</span>
                <span className="day-meta">{d.exercises.length} exercises · ~{dayMinutes(d.exercises)} min · {dayKit(d.exercises)}</span>
              </span>
              {isNext && !doneOn && <span className="badge">Next</span>}
              {doneOn && <span className="badge done">Done {shortDay(doneOn)}</span>}
              <ChevronDown size={18} className={`chev ${open === d.id ? 'up' : ''}`} aria-hidden="true" />
            </button>
            {open === d.id && (
              <>
                <ul className="tiles">
                  {d.exercises.map((item, n) => {
                    const ex = EXERCISE_BY_ID[item.id];
                    return <Tile key={item.id} ex={ex} num={n + 1} dose={doseLabel(ex, item)} sub={`${item.sets} sets × ${repsLabel(ex, item.reps)} · rest ${mmss(item.rest)}`} onOpen={onOpen} />;
                  })}
                </ul>
                <button type="button" className="btn primary block" onClick={() => onStart(d)}>Start {d.name} workout</button>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* ── Live workout log ───────────────────────────────────────────────── */
function RestBar({ rest, setRest }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!rest) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [rest]);
  const left = rest ? Math.ceil((rest.endsAt - Date.now()) / 1000) : 0;
  useEffect(() => {
    if (rest && left <= 0 && !rest.buzzed) {
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported */ }
      setRest({ ...rest, buzzed: true });
    }
  }, [rest, left, setRest]);
  if (!rest) return null;
  const pct = Math.max(0, Math.min(100, (left / rest.total) * 100));
  return (
    <div className={`rest-bar ${left <= 0 ? 'over' : ''}`} role="timer" aria-live="polite">
      <div className="rest-fill" style={{ width: `${100 - pct}%` }} />
      <span className="rest-time">{left > 0 ? `Rest ${mmss(left)}` : 'Rest over — next set!'}</span>
      <button type="button" className="btn sm" onClick={() => setRest({ ...rest, endsAt: rest.endsAt - 15000, total: Math.max(15, rest.total - 15) })}>−15</button>
      <button type="button" className="btn sm" onClick={() => setRest({ ...rest, endsAt: rest.endsAt + 15000, total: rest.total + 15 })}>+15</button>
      <button type="button" className="btn sm" onClick={() => setRest(null)}>{left > 0 ? 'Skip' : 'OK'}</button>
    </div>
  );
}

function WorkoutView({ date, onOpen, goPlan, onStart }) {
  const { state, dispatch } = useStore();
  const w = state.workouts[date];
  const days = planDays(state.gym);
  const day = w && days.find((d) => d.id === w.dayId);
  const [rest, setRest] = useState(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!w || w.finishedAt) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [w]);

  if (!w) {
    const next = nextPlanDay(state.workouts, days, date);
    return (
      <Card className="empty-workout">
        <span className="hero-icon" aria-hidden="true"><Dumbbell size={28} /></span>
        <h2>Today: {next.name}</h2>
        <p className="muted">{next.focus} · {next.exercises.length} exercises · about {Math.round(next.exercises.reduce((a, e) => a + e.sets * (45 + e.rest), 0) / 60)} min</p>
        <button type="button" className="btn primary block" onClick={() => onStart(next)}>Start workout</button>
        <button type="button" className="btn ghost block" onClick={goPlan}>Pick a different day</button>
      </Card>
    );
  }

  const stats = sessionStats(w);
  const order = [...new Set(w.sets.map((s) => s.exId))];
  const planItem = (exId) => day?.exercises.find((e) => e.id === exId) || { reps: [8, 12], rest: 90, sets: 3 };
  const prsToday = w.sets.filter((s) => isRecord(state.workouts, date, s));
  const update = (id, patch) => dispatch({ type: 'WORKOUT_SET_UPDATE', date, id, patch });

  if (w.finishedAt) {
    return (
      <div className="stack">
        <Card className="summary">
          <span className="hero-icon gold" aria-hidden="true"><Trophy size={28} /></span>
          <h2>{day?.name || 'Workout'} done!</h2>
          <div className="stats">
            <div className="stat"><b>{stats.sets}</b><span>sets</span></div>
            <div className="stat"><b>{fmt(stats.volume)}</b><span>kg lifted</span></div>
            <div className="stat"><b>{stats.exercises}</b><span>exercises</span></div>
            <div className="stat"><b>{stats.minutes ?? '–'}</b><span>minutes</span></div>
          </div>
          {prsToday.length > 0 && (
            <div className="prs">
              <b>New personal records</b>
              <ul className="plain">{prsToday.map((s) => <li key={s.id}><Trophy size={14} /> {EXERCISE_BY_ID[s.exId].name}: {s.kg ? `${s.kg} kg × ${s.reps}` : `${s.reps}`}</li>)}</ul>
            </div>
          )}
        </Card>
        {order.map((exId) => (
          <Card key={exId} title={EXERCISE_BY_ID[exId].name}>
            <p className="small">{w.sets.filter((s) => s.exId === exId).map((s) => (s.kg ? `${s.kg} kg × ${s.reps}` : `${s.reps}${EXERCISE_BY_ID[exId].unit === 'time' ? ' s' : ''}`)).join(' · ')}</p>
          </Card>
        ))}
        <button type="button" className="btn danger" onClick={() => confirm('Delete this workout?') && dispatch({ type: 'WORKOUT_DISCARD', date })}>Delete workout</button>
      </div>
    );
  }

  return (
    <div className="stack with-rest">
      <Card className="session-head">
        <div className="row between">
          <div><h2>{day?.name || 'Workout'}</h2><span className="muted small">{Math.round((Date.now() - w.startedAt) / 60000)} min · {stats.sets}/{w.sets.length} sets · {fmt(stats.volume)} kg</span></div>
          <button type="button" className="btn primary" disabled={!stats.sets} onClick={() => { setRest(null); dispatch({ type: 'WORKOUT_FINISH', date }); }}>Finish</button>
        </div>
        <div className="bar"><div style={{ width: `${(stats.sets / Math.max(1, w.sets.length)) * 100}%`, background: 'var(--accent)' }} /></div>
      </Card>

      {order.map((exId) => {
        const ex = EXERCISE_BY_ID[exId];
        const item = planItem(exId);
        const last = lastPerformance(state.workouts, exId, date);
        const next = suggestNext(last, item, ex);
        const sets = w.sets.filter((s) => s.exId === exId);
        const timed = ex.unit === 'time';
        return (
          <section key={exId} className="card ex-card">
            <button type="button" className="ex-card-head" onClick={() => onOpen(exId)}>
              <Thumb ex={ex} />
              <span className="grow">
                <b>{ex.name}</b>
                <span className="muted small">Target {item.sets} × {repsLabel(ex, item.reps)} · rest {mmss(item.rest)}</span>
                <span className="small feel-line"><Target size={13} aria-hidden="true" /> {ex.feel.split('.')[0]}.</span>
              </span>
              <span className="how-link">How?</span>
            </button>
            {next && <p className="tip small"><TrendingUp size={14} aria-hidden="true" /> {next.why}</p>}
            <table className="sets">
              <thead><tr><th>Set</th><th>Last</th>{!timed && <th>kg</th>}<th>{timed ? 'sec' : 'reps'}</th><th aria-label="Done" /></tr></thead>
              <tbody>
                {sets.map((s, i) => {
                  const prev = last?.sets[i];
                  const pr = isRecord(state.workouts, date, s);
                  return (
                    <tr key={s.id} className={s.done ? 'done' : ''}>
                      <td>
                        <button type="button" className={`set-type t-${s.type}`} title={`${SET_TYPES[s.type].label} — tap to change`}
                          onClick={() => { const keys = Object.keys(SET_TYPES); update(s.id, { type: keys[(keys.indexOf(s.type) + 1) % keys.length] }); }}>
                          {SET_TYPES[s.type].short || i + 1}
                        </button>
                      </td>
                      <td className="muted small">{prev ? (prev.kg ? `${prev.kg}×${prev.reps}` : prev.reps) : '–'}</td>
                      {!timed && <td><input type="number" inputMode="decimal" step="0.5" min="0" value={s.kg} aria-label={`Set ${i + 1} weight in kg`} onChange={(e) => update(s.id, { kg: e.target.value === '' ? '' : Number(e.target.value) })} /></td>}
                      <td><input type="number" inputMode="numeric" min="0" value={s.reps} aria-label={`Set ${i + 1} ${timed ? 'seconds' : 'reps'}`} onChange={(e) => update(s.id, { reps: e.target.value === '' ? '' : Number(e.target.value) })} /></td>
                      <td>
                        <button type="button" className={`tick ${s.done ? 'on' : ''}`} aria-pressed={s.done} aria-label={`Mark set ${i + 1} done`}
                          onClick={() => {
                            update(s.id, { done: !s.done });
                            if (!s.done) setRest({ endsAt: Date.now() + item.rest * 1000, total: item.rest });
                          }}><Check size={16} strokeWidth={3} /></button>
                        {pr && <span className="pr-badge" title="New personal record">PR</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="row between">
              <button type="button" className="btn ghost sm" onClick={() => dispatch({ type: 'WORKOUT_SET_ADD', date, exId })}>+ Add set</button>
              {sets.length > 1 && <button type="button" className="btn ghost sm" onClick={() => dispatch({ type: 'WORKOUT_SET_REMOVE', date, id: sets[sets.length - 1].id })}>− Remove set</button>}
            </div>
          </section>
        );
      })}
      <button type="button" className="btn danger" onClick={() => confirm('Discard this workout? Logged sets will be lost.') && dispatch({ type: 'WORKOUT_DISCARD', date })}>Discard workout</button>
      <RestBar rest={rest} setRest={setRest} />
    </div>
  );
}

/* ── Exercise library ───────────────────────────────────────────────── */
function LibraryView({ onOpen }) {
  const [muscle, setMuscle] = useState(null);
  const [q, setQ] = useState('');
  const list = useMemo(() => EXERCISES.filter((e) => (!muscle || e.primary.includes(muscle) || e.secondary.includes(muscle))
    && (!q || `${e.name} ${e.equipment}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (muscle ? Number(b.primary.includes(muscle)) - Number(a.primary.includes(muscle)) : 0)), [muscle, q]);
  return (
    <div className="stack">
      <Card title="Tap a muscle">
        <BodyMap selected={muscle} onPick={(m) => setMuscle(muscle === m ? null : m)} />
        <div className="chips scroll">
          <button type="button" className={`chip ${!muscle ? 'on' : ''}`} onClick={() => setMuscle(null)}>All</button>
          {Object.entries(MUSCLES).map(([id, m]) => <button key={id} type="button" className={`chip ${muscle === id ? 'on' : ''}`} onClick={() => setMuscle(id)}>{m.label}</button>)}
        </div>
      </Card>
      <input className="search" type="search" placeholder="Search exercises or equipment" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exercises" />
      <p className="muted small lib-count">{list.length} exercise{list.length === 1 ? '' : 's'}{muscle ? ` for ${MUSCLES[muscle].label.toLowerCase()}` : ''}</p>
      <ul className="tiles">
        {list.map((ex) => <Tile key={ex.id} ex={ex} sub={`${cap(ex.equipment)} · ${ex.level}`} onOpen={onOpen} />)}
      </ul>
      {!list.length && <p className="muted small center">No exercise matches.</p>}
    </div>
  );
}

export default function Gym({ date }) {
  const { state, dispatch } = useStore();
  const active = state.workouts[date];
  const [view, setView] = useState(active && !active.finishedAt ? 'workout' : 'plan');
  const [detail, setDetail] = useState(null);
  const start = (day) => {
    if (active && !active.finishedAt && !confirm('Replace the workout already in progress?')) return;
    dispatch({ type: 'WORKOUT_START', date, session: buildSession(day, state.workouts, date) });
    setView('workout');
  };
  return (
    <div className="stack">
      <Segmented value={view} onChange={setView} options={[
        { value: 'plan', label: 'Plan' },
        { value: 'workout', label: active && !active.finishedAt ? <span className="live">Workout</span> : 'Workout' },
        { value: 'library', label: 'Exercises' },
      ]} />
      {view === 'plan' && <PlanView date={date} onStart={start} onOpen={setDetail} />}
      {view === 'workout' && <WorkoutView date={date} onOpen={setDetail} goPlan={() => setView('plan')} onStart={start} />}
      {view === 'library' && <LibraryView onOpen={setDetail} />}
      {date !== dateKey() && <p className="muted small center">You are viewing {shortDay(date)}. Workouts are saved to that day.</p>}
      <ExerciseSheet id={detail} onClose={() => setDetail(null)} onOpen={setDetail} />
    </div>
  );
}
