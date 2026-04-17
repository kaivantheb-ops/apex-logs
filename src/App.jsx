import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { supabase } from './lib/supabase';

// ---------- Defaults (used until user_goals row is loaded) ----------
const DEFAULT_GOALS = {
  calorie_target: 2200,
  protein_target: 185,
  carbs_target: 0,
  fats_target: 0,
};
const LIFT_BONUS = 350;
const CARDIO_BONUS = 300;

const OFF_URL = 'https://world.openfoodfacts.org/api/v2/product';
const CN_URL = 'https://api.calorieninjas.com/v1/nutrition';
const CN_KEY = import.meta.env.VITE_CALORIENINJAS_API_KEY;

// ---------- Helpers ----------
const todayKey = () => new Date().toISOString().slice(0, 10);
const fmt = (n, d = 0) => (Number.isFinite(+n) ? (+n).toFixed(d) : '0');
const cn = (...xs) => xs.filter(Boolean).join(' ');
const emptyTotals = () => ({ calories: 0, protein: 0, carbs: 0, fats: 0 });

const sumMacros = (logs) =>
  logs.reduce(
    (acc, l) => ({
      calories: acc.calories + (+l.calories || 0),
      protein: acc.protein + (+l.protein || 0),
      carbs: acc.carbs + (+l.carbs || 0),
      fats: acc.fats + (+l.fats || 0),
    }),
    emptyTotals()
  );

// Fuzzy search: every word in the query must appear somewhere in the target
const fuzzyMatch = (query, target) => {
  const q = query.toLowerCase().trim();
  const t = target.toLowerCase();
  if (!q) return false;
  return q.split(/\s+/).every((word) => t.includes(word));
};

// =====================================================================
//  Reusable UI primitives
// =====================================================================
const Card = ({ children, className = '' }) => (
  <div className={cn('bg-zinc-900/80 border border-zinc-800 rounded-2xl shadow-lg shadow-black/40 p-5', className)}>
    {children}
  </div>
);

const SectionTitle = ({ children, right }) => (
  <div className="flex items-center justify-between mb-3">
    <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">{children}</h2>
    {right}
  </div>
);

const Pill = ({ children, tone = 'default' }) => {
  const tones = {
    default: 'bg-zinc-800 text-zinc-300',
    good: 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20',
    warn: 'bg-amber-500/10 text-amber-400 border border-amber-500/20',
    bad: 'bg-rose-500/10 text-rose-400 border border-rose-500/20',
  };
  return <span className={cn('px-2 py-0.5 rounded-full text-[11px] font-medium', tones[tone])}>{children}</span>;
};

const Button = ({ children, onClick, variant = 'primary', className = '', disabled, type = 'button' }) => {
  const variants = {
    primary: 'bg-emerald-500 hover:bg-emerald-400 text-black font-semibold',
    ghost: 'bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700',
    danger: 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30',
  };
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-xl px-4 py-2.5 text-sm transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed',
        variants[variant],
        className
      )}
    >
      {children}
    </button>
  );
};

const Spinner = () => (
  <div className="inline-block w-4 h-4 border-2 border-zinc-600 border-t-emerald-400 rounded-full animate-spin" />
);

const NumericInput = ({ label, value, onChange, unit = '', className = '' }) => (
  <div className={className}>
    <label className="block text-[10px] uppercase tracking-wider text-zinc-500 mb-1">{label}</label>
    <div className="flex items-center gap-1.5">
      <input
        type="number"
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-500/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
      {unit && <span className="text-xs text-zinc-500 shrink-0">{unit}</span>}
    </div>
  </div>
);

// =====================================================================
//  Calorie Gauge
// =====================================================================
const CalorieGauge = ({ consumed, goal }) => {
  const remaining = Math.max(0, goal - consumed);
  const pct = Math.min(100, goal > 0 ? (consumed / goal) * 100 : 0);
  const size = 220;
  const stroke = 14;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;
  const over = consumed > goal;

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} stroke="currentColor" className="text-zinc-800" strokeWidth={stroke} fill="none" />
          <circle
            cx={size / 2} cy={size / 2} r={r}
            stroke="currentColor"
            className={over ? 'text-rose-400' : 'text-emerald-400'}
            strokeWidth={stroke} strokeLinecap="round" fill="none"
            strokeDasharray={c} strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 600ms ease' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[11px] uppercase tracking-widest text-zinc-500">Remaining</span>
          <span className={cn('text-4xl font-bold tabular-nums', over ? 'text-rose-400' : 'text-emerald-400')}>
            {fmt(remaining)}
          </span>
          <span className="text-xs text-zinc-400 mt-1">of {fmt(goal)} kcal</span>
        </div>
      </div>
    </div>
  );
};

// =====================================================================
//  Macro Bar
// =====================================================================
const MacroBar = ({ label, value, goal, unit = 'g', accent = 'emerald' }) => {
  const pct = goal > 0 ? Math.min(100, (value / goal) * 100) : 0;
  const accents = { emerald: 'bg-emerald-400', sky: 'bg-sky-400', amber: 'bg-amber-400' };
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-xs uppercase tracking-wider text-zinc-400">{label}</span>
        <span className="text-xs tabular-nums text-zinc-300">
          <span className="font-semibold text-zinc-100">{fmt(value)}</span>
          {goal > 0 ? <span className="text-zinc-500"> / {fmt(goal)}{unit}</span> : <span className="text-zinc-500">{unit}</span>}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
        <div className={cn('h-full rounded-full transition-all duration-500', accents[accent])} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

// =====================================================================
//  Barcode Scanner overlay
// =====================================================================
const BarcodeScanner = ({ onClose, onDetected }) => {
  const scannerRef = useRef(null);
  const instanceRef = useRef(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const elementId = 'qr-reader';
    const html5Qr = new Html5Qrcode(elementId);
    instanceRef.current = html5Qr;
    let stopped = false;

    html5Qr
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 260, height: 160 } },
        (decoded) => {
          if (stopped) return;
          stopped = true;
          html5Qr.stop().then(() => { html5Qr.clear(); onDetected(decoded); }).catch(() => onDetected(decoded));
        },
        () => {}
      )
      .catch((err) => setError(err?.message || 'Camera unavailable'));

    return () => {
      try {
        if (instanceRef.current?.isScanning) instanceRef.current.stop().then(() => instanceRef.current.clear()).catch(() => {});
      } catch (_) {}
    };
  }, [onDetected]);

  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col">
      <div className="flex items-center justify-between p-4">
        <h3 className="text-zinc-100 font-semibold">Scan barcode</h3>
        <button onClick={onClose} className="text-zinc-400 hover:text-zinc-100 text-sm">Close</button>
      </div>
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-sm">
          <div id="qr-reader" ref={scannerRef} className="rounded-2xl overflow-hidden" />
          {error && <p className="mt-4 text-sm text-rose-400 text-center">{error}</p>}
          <p className="mt-4 text-xs text-center text-zinc-500">Align the product barcode within the frame</p>
        </div>
      </div>
    </div>
  );
};

// =====================================================================
//  API fetchers
// =====================================================================
async function fetchFromOFF(barcode) {
  const res = await fetch(`${OFF_URL}/${barcode}.json`);
  if (!res.ok) throw new Error('Lookup failed');
  const data = await res.json();
  if (data.status !== 1 || !data.product) throw new Error('Product not found');
  const p = data.product;
  const n = p.nutriments || {};
  const kcal = n['energy-kcal_serving'] ?? n['energy-kcal_100g'];
  const protein = n['proteins_serving'] ?? n['proteins_100g'];
  const carbs = n['carbohydrates_serving'] ?? n['carbohydrates_100g'];
  const fats = n['fat_serving'] ?? n['fat_100g'];
  if (kcal == null || protein == null) throw new Error('Nutrition data incomplete for this item');
  return {
    name: p.product_name || p.generic_name || 'Unknown product',
    calories: Math.round(+kcal),
    protein: +(+protein).toFixed(1),
    carbs: +(+carbs || 0).toFixed(1),
    fats: +(+fats || 0).toFixed(1),
    source: 'barcode',
    barcode,
  };
}

async function fetchFromCN(query) {
  if (!CN_KEY) throw new Error('CalorieNinjas key missing');
  const res = await fetch(`${CN_URL}?query=${encodeURIComponent(query)}`, {
    headers: { 'X-Api-Key': CN_KEY },
  });
  if (!res.ok) throw new Error('Parse failed');
  const data = await res.json();
  if (!data.items || data.items.length === 0) throw new Error('Could not parse that food');
  const agg = data.items.reduce(
    (acc, i) => ({
      calories: acc.calories + (i.calories || 0),
      protein: acc.protein + (i.protein_g || 0),
      carbs: acc.carbs + (i.carbohydrates_total_g || 0),
      fats: acc.fats + (i.fat_total_g || 0),
    }),
    emptyTotals()
  );
  return {
    name: data.items.map((i) => i.name).join(', '),
    calories: Math.round(agg.calories),
    protein: +agg.protein.toFixed(1),
    carbs: +agg.carbs.toFixed(1),
    fats: +agg.fats.toFixed(1),
    source: 'manual',
  };
}

// =====================================================================
//  Confirm food modal — includes "Save to My Foods" toggle
// =====================================================================
const ConfirmFoodModal = ({ food, onCancel, onConfirm, saving, onSaveToLibrary }) => {
  const [saveToLib, setSaveToLib] = useState(false);

  return (
    <div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-5 shadow-2xl">
        <h3 className="text-lg font-semibold text-zinc-100 mb-1">Confirm food</h3>
        <p className="text-sm text-zinc-400 mb-4 line-clamp-2">{food.name}</p>
        <div className="grid grid-cols-4 gap-2 mb-4">
          {[
            ['kcal', food.calories],
            ['P', `${food.protein}g`],
            ['C', `${food.carbs}g`],
            ['F', `${food.fats}g`],
          ].map(([k, v]) => (
            <div key={k} className="bg-zinc-800/60 rounded-xl p-2 text-center">
              <div className="text-[10px] uppercase text-zinc-500 tracking-wider">{k}</div>
              <div className="text-sm font-semibold text-zinc-100 tabular-nums">{v}</div>
            </div>
          ))}
        </div>
        {/* Save to library toggle */}
        <button
          type="button"
          onClick={() => setSaveToLib((v) => !v)}
          className={cn(
            'w-full flex items-center justify-between rounded-xl px-3 py-2.5 mb-4 text-sm transition-colors border',
            saveToLib
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-zinc-800/60 border-zinc-700 text-zinc-400'
          )}
        >
          <span>Save to My Foods</span>
          <span className={cn(
            'w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold transition-colors',
            saveToLib ? 'bg-emerald-500 text-black' : 'bg-zinc-700 text-zinc-500'
          )}>
            {saveToLib ? '✓' : ''}
          </span>
        </button>
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onCancel} disabled={saving}>Cancel</Button>
          <Button
            className="flex-1"
            onClick={() => {
              onConfirm();
              if (saveToLib) onSaveToLibrary(food);
            }}
            disabled={saving}
          >
            {saving ? <Spinner /> : 'Log food'}
          </Button>
        </div>
      </div>
    </div>
  );
};

// =====================================================================
//  Goals editor modal
// =====================================================================
const GoalsModal = ({ goals, onClose, onSave, saving }) => {
  const [draft, setDraft] = useState({ ...goals });
  const set = (key) => (val) => setDraft((d) => ({ ...d, [key]: val }));

  const handleSave = () => {
    onSave({
      calorie_target: Math.max(0, Math.round(+draft.calorie_target || 0)),
      protein_target: Math.max(0, Math.round(+draft.protein_target || 0)),
      carbs_target: Math.max(0, Math.round(+draft.carbs_target || 0)),
      fats_target: Math.max(0, Math.round(+draft.fats_target || 0)),
    });
  };

  return (
    <div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-5 shadow-2xl">
        <h3 className="text-lg font-semibold text-zinc-100 mb-1">Edit goals</h3>
        <p className="text-xs text-zinc-500 mb-5">Set your daily targets. Leave carbs or fats at 0 for no cap.</p>
        <div className="grid grid-cols-2 gap-3 mb-5">
          <NumericInput label="Calories" value={draft.calorie_target} onChange={set('calorie_target')} unit="kcal" />
          <NumericInput label="Protein" value={draft.protein_target} onChange={set('protein_target')} unit="g" />
          <NumericInput label="Carbs" value={draft.carbs_target} onChange={set('carbs_target')} unit="g" />
          <NumericInput label="Fats" value={draft.fats_target} onChange={set('fats_target')} unit="g" />
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button className="flex-1" onClick={handleSave} disabled={saving}>
            {saving ? <Spinner /> : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
};

// =====================================================================
//  Saved Foods drawer
// =====================================================================
const SavedFoodsDrawer = ({ foods, onClose, onSelect, onDelete }) => (
  <div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
    <div className="w-full max-w-md max-h-[80vh] bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col">
      <div className="flex items-center justify-between p-5 pb-3 shrink-0">
        <h3 className="text-lg font-semibold text-zinc-100">My Foods</h3>
        <button onClick={onClose} className="text-zinc-400 hover:text-zinc-100 text-sm">Close</button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 pb-5">
        {foods.length === 0 ? (
          <p className="text-sm text-zinc-500 text-center py-8">
            No saved foods yet. Toggle "Save to My Foods" when logging to build your library.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {foods.map((f) => (
              <li key={f.id} className="py-3 flex items-start gap-3">
                <button onClick={() => onSelect(f)} className="flex-1 text-left min-w-0 group">
                  <p className="text-sm text-zinc-100 group-hover:text-emerald-300 transition-colors truncate">{f.name}</p>
                  <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                    {fmt(f.calories)} kcal · P {fmt(f.protein)} · C {fmt(f.carbs)} · F {fmt(f.fats)}
                  </p>
                </button>
                <button onClick={() => onDelete(f.id)} className="text-xs text-zinc-600 hover:text-rose-400 shrink-0 pt-1">
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  </div>
);

// =====================================================================
//  Main App
// =====================================================================
export default function App() {
  // Data
  const [foodLogs, setFoodLogs] = useState([]);
  const [exerciseLogs, setExerciseLogs] = useState([]);
  const [savedFoods, setSavedFoods] = useState([]);
  const [goals, setGoals] = useState(DEFAULT_GOALS);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);

  // UI state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pendingFood, setPendingFood] = useState(null);
  const [savingFood, setSavingFood] = useState(false);
  const [manualText, setManualText] = useState('');
  const [parsingManual, setParsingManual] = useState(false);
  const [listening, setListening] = useState(false);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [savingGoals, setSavingGoals] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [entryMode, setEntryMode] = useState('ai'); // 'ai' | 'manual'
  const [manualDraft, setManualDraft] = useState({ name: '', calories: '', protein: '', carbs: '', fats: '' });

  const recognitionRef = useRef(null);
  const inputRef = useRef(null);
  const date = todayKey();

  // ---------- Banner ----------
  const flash = useCallback((type, msg) => {
    setBanner({ type, msg });
    setTimeout(() => setBanner(null), 3500);
  }, []);

  // ---------- Load all data on mount ----------
  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        { data: foods, error: fErr },
        { data: exs, error: eErr },
        { data: saved, error: sErr },
        { data: goalsRow, error: gErr },
      ] = await Promise.all([
        supabase.from('food_logs').select('*').eq('log_date', date).order('created_at', { ascending: false }),
        supabase.from('exercise_logs').select('*').eq('log_date', date).order('created_at', { ascending: false }),
        supabase.from('saved_foods').select('*').order('name', { ascending: true }),
        supabase.from('user_goals').select('*').limit(1).maybeSingle(),
      ]);
      if (fErr) throw fErr;
      if (eErr) throw eErr;
      if (sErr) throw sErr;
      if (gErr) throw gErr;
      setFoodLogs(foods || []);
      setExerciseLogs(exs || []);
      setSavedFoods(saved || []);
      if (goalsRow) {
        setGoals({
          calorie_target: goalsRow.calorie_target ?? DEFAULT_GOALS.calorie_target,
          protein_target: goalsRow.protein_target ?? DEFAULT_GOALS.protein_target,
          carbs_target: goalsRow.carbs_target ?? DEFAULT_GOALS.carbs_target,
          fats_target: goalsRow.fats_target ?? DEFAULT_GOALS.fats_target,
        });
      }
    } catch (e) {
      flash('bad', `Failed to load: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [date, flash]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // ---------- Derived ----------
  const totals = useMemo(() => sumMacros(foodLogs), [foodLogs]);
  const bonusKcal = useMemo(() => exerciseLogs.reduce((a, l) => a + (l.calorie_bonus || 0), 0), [exerciseLogs]);
  const dailyGoal = goals.calorie_target + bonusKcal;
  const remaining = dailyGoal - totals.calories;

  // Suggestions from saved foods based on input text
  const suggestions = useMemo(() => {
    const q = manualText.trim();
    if (q.length < 2) return [];
    return savedFoods.filter((f) => fuzzyMatch(q, f.name)).slice(0, 5);
  }, [manualText, savedFoods]);

  // ---------- Save / persist goals ----------
  const handleSaveGoals = async (newGoals) => {
    setSavingGoals(true);
    try {
      const { error } = await supabase
        .from('user_goals')
        .upsert({ id: 'default', ...newGoals }, { onConflict: 'id' });
      if (error) throw error;
      setGoals(newGoals);
      setGoalsOpen(false);
      flash('good', 'Goals updated');
    } catch (e) {
      flash('bad', `Could not save goals: ${e.message}`);
    } finally {
      setSavingGoals(false);
    }
  };

  // ---------- Saved foods library ----------
  const saveToLibrary = async (food) => {
    try {
      const existing = savedFoods.find((f) => f.name.toLowerCase() === food.name.toLowerCase());
      if (existing) return;
      const row = { name: food.name, calories: food.calories, protein: food.protein, carbs: food.carbs, fats: food.fats };
      const { data, error } = await supabase.from('saved_foods').insert(row).select().single();
      if (error) throw error;
      setSavedFoods((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      flash('good', `Saved "${food.name}" to library`);
    } catch (e) {
      flash('warn', `Library save failed: ${e.message}`);
    }
  };

  const deleteFromLibrary = async (id) => {
    const prev = savedFoods;
    setSavedFoods((xs) => xs.filter((x) => x.id !== id));
    const { error } = await supabase.from('saved_foods').delete().eq('id', id);
    if (error) { setSavedFoods(prev); flash('bad', 'Could not delete'); }
  };

  // ---------- Save food log ----------
  const saveFood = async (food) => {
    setSavingFood(true);
    try {
      const row = {
        log_date: date,
        name: food.name,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs,
        fats: food.fats,
        source: food.source || 'manual',
        barcode: food.barcode || null,
      };
      const { data, error } = await supabase.from('food_logs').insert(row).select().single();
      if (error) throw error;
      setFoodLogs((prev) => [data, ...prev]);
      setPendingFood(null);
      flash('good', `Logged ${food.name}`);
    } catch (e) {
      flash('bad', `Save failed: ${e.message}`);
    } finally {
      setSavingFood(false);
    }
  };

  const deleteFood = async (id) => {
    const prev = foodLogs;
    setFoodLogs((xs) => xs.filter((x) => x.id !== id));
    const { error } = await supabase.from('food_logs').delete().eq('id', id);
    if (error) { setFoodLogs(prev); flash('bad', 'Could not delete'); }
  };

  // ---------- Select from saved foods (skip API) ----------
  const selectSavedFood = (saved) => {
    setPendingFood({
      name: saved.name,
      calories: saved.calories,
      protein: saved.protein,
      carbs: saved.carbs,
      fats: saved.fats,
      source: 'saved',
    });
    setManualText('');
    setShowSuggestions(false);
    setDrawerOpen(false);
  };

  // ---------- Barcode flow ----------
  const handleBarcode = async (code) => {
    setScannerOpen(false);
    try {
      flash('default', 'Looking up product…');
      const food = await fetchFromOFF(code);
      setPendingFood(food);
      setBanner(null);
    } catch (e) {
      flash('bad', e.message || 'Barcode lookup failed');
    }
  };

  // ---------- Manual flow (saved-first, then API) ----------
  const handleManualParse = async () => {
    const q = manualText.trim();
    if (!q) return;

    // Exact match against saved foods → skip API entirely
    const match = savedFoods.find((f) => f.name.toLowerCase() === q.toLowerCase());
    if (match) {
      selectSavedFood(match);
      return;
    }

    setParsingManual(true);
    setShowSuggestions(false);
    try {
      const food = await fetchFromCN(q);
      setPendingFood(food);
      setManualText('');
    } catch (e) {
      flash('bad', e.message || 'Could not parse food');
    } finally {
      setParsingManual(false);
    }
  };

  // ---------- Manual entry flow (custom macros) ----------
  const handleManualEntry = () => {
    const { name, calories, protein, carbs, fats } = manualDraft;
    if (!name.trim()) { flash('warn', 'Enter a food name'); return; }
    if (!calories && !protein) { flash('warn', 'Enter at least calories or protein'); return; }
    setPendingFood({
      name: name.trim(),
      calories: Math.round(+calories || 0),
      protein: +(+protein || 0).toFixed(1),
      carbs: +(+carbs || 0).toFixed(1),
      fats: +(+fats || 0).toFixed(1),
      source: 'manual',
    });
    setManualDraft({ name: '', calories: '', protein: '', carbs: '', fats: '' });
  };

  // ---------- Voice exercise flow ----------
  const startListening = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { flash('bad', 'Speech recognition not supported on this device'); return; }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => setListening(true);
    rec.onerror = (e) => { setListening(false); flash('bad', `Mic error: ${e.error || 'unknown'}`); };
    rec.onend = () => setListening(false);
    rec.onresult = async (event) => {
      const transcript = event.results[0][0].transcript.toLowerCase();
      await handleTranscript(transcript);
    };
    recognitionRef.current = rec;
    try { rec.start(); } catch (e) { setListening(false); flash('bad', 'Could not start mic'); }
  };

  const handleTranscript = async (transcript) => {
    let bonus = 0;
    const tags = [];
    if (/\b(lift|heavy)\b/.test(transcript)) { bonus += LIFT_BONUS; tags.push('lift'); }
    if (/\b(run|cardio)\b/.test(transcript)) { bonus += CARDIO_BONUS; tags.push('cardio'); }
    try {
      const row = { log_date: date, transcript, tags: tags.join(','), calorie_bonus: bonus };
      const { data, error } = await supabase.from('exercise_logs').insert(row).select().single();
      if (error) throw error;
      setExerciseLogs((prev) => [data, ...prev]);
      if (bonus > 0) flash('good', `+${bonus} kcal (${tags.join(' + ')})`);
      else flash('warn', 'Logged, no keywords matched');
    } catch (e) {
      flash('bad', `Save failed: ${e.message}`);
    }
  };

  // =====================================================================
  //  Render
  // =====================================================================
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto max-w-xl px-4 pt-8 pb-24">
        {/* Header */}
        <header className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Apex <span className="text-emerald-400">Logs</span>
            </h1>
            <p className="text-xs text-zinc-500 mt-0.5">
              {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
            </p>
          </div>
          <div className="flex flex-col items-end">
            <Pill tone="good">Recomp</Pill>
            <span className="text-[10px] text-zinc-500 mt-1">10–11% BF target</span>
          </div>
        </header>

        {/* Banner */}
        {banner && (
          <div className={cn(
            'mb-4 rounded-xl px-4 py-2.5 text-sm border',
            banner.type === 'good' && 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
            banner.type === 'bad' && 'bg-rose-500/10 text-rose-300 border-rose-500/20',
            banner.type === 'warn' && 'bg-amber-500/10 text-amber-300 border-amber-500/20',
            banner.type === 'default' && 'bg-zinc-800/60 text-zinc-300 border-zinc-700'
          )}>
            {banner.msg}
          </div>
        )}

        {/* -------- Gauge card -------- */}
        <Card className="mb-4">
          <CalorieGauge consumed={totals.calories} goal={dailyGoal} />
          <div className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div>
              <div className="text-[10px] uppercase text-zinc-500 tracking-wider">Consumed</div>
              <div className="text-lg font-semibold tabular-nums">{fmt(totals.calories)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-zinc-500 tracking-wider">Goal</div>
              <div className="text-lg font-semibold tabular-nums text-emerald-400">{fmt(dailyGoal)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-zinc-500 tracking-wider">Remaining</div>
              <div className={cn('text-lg font-semibold tabular-nums', remaining < 0 ? 'text-rose-400' : 'text-zinc-100')}>
                {fmt(remaining)}
              </div>
            </div>
          </div>
          {bonusKcal > 0 && (
            <div className="mt-4 flex items-center justify-center">
              <Pill tone="good">+{bonusKcal} kcal from training</Pill>
            </div>
          )}
        </Card>

        {/* -------- Macros card + edit button -------- */}
        <Card className="mb-4">
          <SectionTitle
            right={
              <button onClick={() => setGoalsOpen(true)} className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium">
                Edit goals
              </button>
            }
          >
            Macros
          </SectionTitle>
          <div className="space-y-4">
            <MacroBar label="Protein" value={totals.protein} goal={goals.protein_target} accent="emerald" />
            <MacroBar label="Carbs" value={totals.carbs} goal={goals.carbs_target} accent="sky" />
            <MacroBar label="Fats" value={totals.fats} goal={goals.fats_target} accent="amber" />
          </div>
        </Card>

        {/* -------- Log food card -------- */}
        <Card className="mb-4">
          <SectionTitle
            right={
              <button onClick={() => setDrawerOpen(true)} className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium">
                My Foods ({savedFoods.length})
              </button>
            }
          >
            Log food
          </SectionTitle>

          <div className="flex gap-2 mb-3">
            <Button className="flex-1" onClick={() => setScannerOpen(true)}>Scan barcode</Button>
          </div>

          {/* Tab toggle: AI parse vs Manual entry */}
          <div className="flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 mb-3">
            {[
              ['ai', 'AI parse'],
              ['manual', 'Manual entry'],
            ].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setEntryMode(key)}
                className={cn(
                  'flex-1 text-xs font-medium py-2 rounded-lg transition-all',
                  entryMode === key
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-300'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* AI parse mode */}
          {entryMode === 'ai' && (
            <div className="space-y-2 relative">
              <label className="text-xs text-zinc-500">Describe a meal or search saved foods</label>
              <textarea
                ref={inputRef}
                value={manualText}
                onChange={(e) => { setManualText(e.target.value); setShowSuggestions(true); }}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                placeholder='e.g. "cup of granola" or "2 eggs and toast"'
                rows={2}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50 resize-none"
              />

              {/* Suggestion dropdown from saved foods */}
              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute z-30 left-0 right-0 top-[calc(100%-4px)] bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl overflow-hidden">
                  {suggestions.map((s) => (
                    <button
                      key={s.id}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectSavedFood(s)}
                      className="w-full text-left px-3 py-2.5 hover:bg-zinc-800 transition-colors border-b border-zinc-800 last:border-0"
                    >
                      <p className="text-sm text-zinc-100 truncate">{s.name}</p>
                      <p className="text-[11px] text-zinc-500 tabular-nums">
                        {fmt(s.calories)} kcal · P {fmt(s.protein)} · C {fmt(s.carbs)} · F {fmt(s.fats)}
                      </p>
                    </button>
                  ))}
                  <div className="px-3 py-1.5 bg-zinc-950/50">
                    <p className="text-[10px] text-zinc-600 text-center">Tap to log instantly from library</p>
                  </div>
                </div>
              )}

              <Button variant="ghost" className="w-full" onClick={handleManualParse} disabled={parsingManual || !manualText.trim()}>
                {parsingManual ? <Spinner /> : 'Parse & preview'}
              </Button>
            </div>
          )}

          {/* Manual entry mode */}
          {entryMode === 'manual' && (
            <div className="space-y-3">
              <div>
                <label className="block text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Food name</label>
                <input
                  type="text"
                  value={manualDraft.name}
                  onChange={(e) => setManualDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder='e.g. "Cup of Granola"'
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <NumericInput
                  label="Calories"
                  value={manualDraft.calories}
                  onChange={(v) => setManualDraft((d) => ({ ...d, calories: v }))}
                  unit="kcal"
                />
                <NumericInput
                  label="Protein"
                  value={manualDraft.protein}
                  onChange={(v) => setManualDraft((d) => ({ ...d, protein: v }))}
                  unit="g"
                />
                <NumericInput
                  label="Carbs"
                  value={manualDraft.carbs}
                  onChange={(v) => setManualDraft((d) => ({ ...d, carbs: v }))}
                  unit="g"
                />
                <NumericInput
                  label="Fats"
                  value={manualDraft.fats}
                  onChange={(v) => setManualDraft((d) => ({ ...d, fats: v }))}
                  unit="g"
                />
              </div>
              <Button
                variant="ghost"
                className="w-full"
                onClick={handleManualEntry}
                disabled={!manualDraft.name.trim()}
              >
                Preview & log
              </Button>
            </div>
          )}
        </Card>

        {/* -------- Exercise card -------- */}
        <Card className="mb-4">
          <SectionTitle>
            Log training
            <span className="ml-2 text-[10px] normal-case text-zinc-500">say "heavy lift" or "cardio run"</span>
          </SectionTitle>
          <button
            onClick={startListening}
            disabled={listening}
            className={cn(
              'w-full rounded-xl py-4 flex items-center justify-center gap-3 transition-all active:scale-[0.99]',
              listening
                ? 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
                : 'bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100'
            )}
          >
            <span className={cn('w-3 h-3 rounded-full', listening ? 'bg-rose-400 animate-pulse' : 'bg-emerald-400')} />
            <span className="text-sm font-medium">{listening ? 'Listening…' : 'Tap to log training by voice'}</span>
          </button>
        </Card>

        {/* -------- Food log history -------- */}
        <Card className="mb-4">
          <SectionTitle right={<Pill>{foodLogs.length} items</Pill>}>Today's food</SectionTitle>
          {loading ? (
            <div className="flex justify-center py-6"><Spinner /></div>
          ) : foodLogs.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">No food logged yet — scan a barcode or describe a meal to get started.</p>
          ) : (
            <ul className="divide-y divide-zinc-800">
              {foodLogs.map((f) => (
                <li key={f.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-zinc-100 truncate">{f.name}</p>
                    <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                      {fmt(f.calories)} kcal · P {fmt(f.protein)} · C {fmt(f.carbs)} · F {fmt(f.fats)}
                    </p>
                  </div>
                  <button onClick={() => deleteFood(f.id)} className="text-xs text-zinc-500 hover:text-rose-400 shrink-0">Remove</button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* -------- Exercise log history -------- */}
        <Card>
          <SectionTitle right={<Pill>{exerciseLogs.length} logs</Pill>}>Today's training</SectionTitle>
          {loading ? (
            <div className="flex justify-center py-6"><Spinner /></div>
          ) : exerciseLogs.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">No training logged yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-800">
              {exerciseLogs.map((e) => (
                <li key={e.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm text-zinc-200 flex-1">{e.transcript}</p>
                    <Pill tone={e.calorie_bonus > 0 ? 'good' : 'default'}>
                      {e.calorie_bonus > 0 ? `+${e.calorie_bonus}` : '—'}
                    </Pill>
                  </div>
                  {e.tags && <p className="text-[10px] uppercase tracking-wider text-zinc-500 mt-1">{e.tags.replace(',', ' · ')}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* ===== Overlays ===== */}
      {scannerOpen && <BarcodeScanner onClose={() => setScannerOpen(false)} onDetected={handleBarcode} />}

      {pendingFood && (
        <ConfirmFoodModal
          food={pendingFood}
          onCancel={() => setPendingFood(null)}
          onConfirm={() => saveFood(pendingFood)}
          onSaveToLibrary={saveToLibrary}
          saving={savingFood}
        />
      )}

      {goalsOpen && (
        <GoalsModal
          goals={goals}
          onClose={() => setGoalsOpen(false)}
          onSave={handleSaveGoals}
          saving={savingGoals}
        />
      )}

      {drawerOpen && (
        <SavedFoodsDrawer
          foods={savedFoods}
          onClose={() => setDrawerOpen(false)}
          onSelect={selectSavedFood}
          onDelete={deleteFromLibrary}
        />
      )}
    </div>
  );
}