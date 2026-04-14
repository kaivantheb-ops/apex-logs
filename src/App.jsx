import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { supabase } from './lib/supabase';
 
// ---------- Constants ----------
const BASE_CALORIE_GOAL = 2200;
const PROTEIN_GOAL = 185;
const LIFT_BONUS = 350;
const CARDIO_BONUS = 300;
 
const OFF_URL = 'https://world.openfoodfacts.org/api/v2/product';
const CN_URL = 'https://api.calorieninjas.com/v1/nutrition';
const CN_KEY = import.meta.env.VITE_CALORIENINJAS_API_KEY;
 
// ---------- Helpers ----------
const todayKey = () => new Date().toISOString().slice(0, 10);
 
const fmt = (n, d = 0) =>
  Number.isFinite(+n) ? (+n).toFixed(d) : '0';
 
const classNames = (...xs) => xs.filter(Boolean).join(' ');
 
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
 
// ---------- Reusable UI ----------
const Card = ({ children, className = '' }) => (
  <div
    className={classNames(
      'bg-zinc-900/80 border border-zinc-800 rounded-2xl shadow-lg shadow-black/40 p-5',
      className
    )}
  >
    {children}
  </div>
);
 
const SectionTitle = ({ children, right }) => (
  <div className="flex items-center justify-between mb-3">
    <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
      {children}
    </h2>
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
  return (
    <span className={classNames('px-2 py-0.5 rounded-full text-[11px] font-medium', tones[tone])}>
      {children}
    </span>
  );
};
 
const Button = ({ children, onClick, variant = 'primary', className = '', disabled, type = 'button' }) => {
  const variants = {
    primary:
      'bg-emerald-500 hover:bg-emerald-400 text-black font-semibold',
    ghost:
      'bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700',
    danger: 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30',
  };
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={classNames(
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
 
// ---------- Calorie Gauge ----------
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
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke="currentColor"
            className="text-zinc-800"
            strokeWidth={stroke}
            fill="none"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke="currentColor"
            className={over ? 'text-rose-400' : 'text-emerald-400'}
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={c}
            strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 600ms ease' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[11px] uppercase tracking-widest text-zinc-500">
            Remaining
          </span>
          <span
            className={classNames(
              'text-4xl font-bold tabular-nums',
              over ? 'text-rose-400' : 'text-emerald-400'
            )}
          >
            {fmt(remaining)}
          </span>
          <span className="text-xs text-zinc-400 mt-1">
            of {fmt(goal)} kcal
          </span>
        </div>
      </div>
    </div>
  );
};
 
// ---------- Macro Bar ----------
const MacroBar = ({ label, value, goal, unit = 'g', accent = 'emerald' }) => {
  const pct = goal > 0 ? Math.min(100, (value / goal) * 100) : 0;
  const accents = {
    emerald: 'bg-emerald-400',
    sky: 'bg-sky-400',
    amber: 'bg-amber-400',
  };
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <span className="text-xs uppercase tracking-wider text-zinc-400">{label}</span>
        <span className="text-xs tabular-nums text-zinc-300">
          <span className="font-semibold text-zinc-100">{fmt(value)}</span>
          {goal ? <span className="text-zinc-500"> / {fmt(goal)}{unit}</span> : <span className="text-zinc-500">{unit}</span>}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
        <div
          className={classNames('h-full rounded-full transition-all duration-500', accents[accent])}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};
 
// ---------- Barcode Scanner ----------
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
          html5Qr.stop().then(() => {
            html5Qr.clear();
            onDetected(decoded);
          }).catch(() => onDetected(decoded));
        },
        () => {}
      )
      .catch((err) => setError(err?.message || 'Camera unavailable'));
 
    return () => {
      try {
        if (instanceRef.current?.isScanning) {
          instanceRef.current.stop().then(() => instanceRef.current.clear()).catch(() => {});
        }
      } catch (_) {}
    };
  }, [onDetected]);
 
  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col">
      <div className="flex items-center justify-between p-4">
        <h3 className="text-zinc-100 font-semibold">Scan barcode</h3>
        <button
          onClick={onClose}
          className="text-zinc-400 hover:text-zinc-100 text-sm"
        >
          Close
        </button>
      </div>
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-sm">
          <div id="qr-reader" ref={scannerRef} className="rounded-2xl overflow-hidden" />
          {error && (
            <p className="mt-4 text-sm text-rose-400 text-center">{error}</p>
          )}
          <p className="mt-4 text-xs text-center text-zinc-500">
            Align the product barcode within the frame
          </p>
        </div>
      </div>
    </div>
  );
};
 
// ---------- OpenFoodFacts fetch ----------
async function fetchFromOFF(barcode) {
  const res = await fetch(`${OFF_URL}/${barcode}.json`);
  if (!res.ok) throw new Error('Lookup failed');
  const data = await res.json();
  if (data.status !== 1 || !data.product) {
    throw new Error('Product not found');
  }
  const p = data.product;
  const n = p.nutriments || {};
  const kcal = n['energy-kcal_serving'] ?? n['energy-kcal_100g'];
  const protein = n['proteins_serving'] ?? n['proteins_100g'];
  const carbs = n['carbohydrates_serving'] ?? n['carbohydrates_100g'];
  const fats = n['fat_serving'] ?? n['fat_100g'];
  if (kcal == null || protein == null) {
    throw new Error('Nutrition data incomplete for this item');
  }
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
 
// ---------- CalorieNinjas fetch ----------
async function fetchFromCN(query) {
  if (!CN_KEY) throw new Error('CalorieNinjas key missing');
  const res = await fetch(`${CN_URL}?query=${encodeURIComponent(query)}`, {
    headers: { 'X-Api-Key': CN_KEY },
  });
  if (!res.ok) throw new Error('Parse failed');
  const data = await res.json();
  if (!data.items || data.items.length === 0) {
    throw new Error('Could not parse that food');
  }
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
 
// ---------- Confirm food modal ----------
const ConfirmFoodModal = ({ food, onCancel, onConfirm, saving }) => (
  <div className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
    <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl p-5 shadow-2xl">
      <h3 className="text-lg font-semibold text-zinc-100 mb-1">Confirm food</h3>
      <p className="text-sm text-zinc-400 mb-4 line-clamp-2">{food.name}</p>
      <div className="grid grid-cols-4 gap-2 mb-5">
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
      <div className="flex gap-2">
        <Button variant="ghost" className="flex-1" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button className="flex-1" onClick={onConfirm} disabled={saving}>
          {saving ? <Spinner /> : 'Log food'}
        </Button>
      </div>
    </div>
  </div>
);
 
// ---------- Main App ----------
export default function App() {
  const [foodLogs, setFoodLogs] = useState([]);
  const [exerciseLogs, setExerciseLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null); // {type, msg}
 
  // scanner/manual/voice state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pendingFood, setPendingFood] = useState(null);
  const [savingFood, setSavingFood] = useState(false);
  const [manualText, setManualText] = useState('');
  const [parsingManual, setParsingManual] = useState(false);
  const [manualMacros, setManualMacros] = useState({
  name: '',
  calories: '',
  protein: '',
  carbs: '',
  fats: '',
});
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef(null);
 
  const date = todayKey();
 
  // ---------- Banner ----------
  const flash = useCallback((type, msg) => {
    setBanner({ type, msg });
    setTimeout(() => setBanner(null), 3500);
  }, []);
 
  // ---------- Load today's data ----------
  const loadToday = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: foods, error: fErr }, { data: exs, error: eErr }] =
        await Promise.all([
          supabase
            .from('food_logs')
            .select('*')
            .eq('log_date', date)
            .order('created_at', { ascending: false }),
          supabase
            .from('exercise_logs')
            .select('*')
            .eq('log_date', date)
            .order('created_at', { ascending: false }),
        ]);
      if (fErr) throw fErr;
      if (eErr) throw eErr;
      setFoodLogs(foods || []);
      setExerciseLogs(exs || []);
    } catch (e) {
      flash('bad', `Failed to load: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [date, flash]);
 
  useEffect(() => {
    loadToday();
  }, [loadToday]);
 
  // ---------- Derived totals/goal ----------
  const totals = useMemo(() => sumMacros(foodLogs), [foodLogs]);
 
  const bonusKcal = useMemo(
    () => exerciseLogs.reduce((a, l) => a + (l.calorie_bonus || 0), 0),
    [exerciseLogs]
  );
 
  const dailyGoal = BASE_CALORIE_GOAL + bonusKcal;
  const remaining = dailyGoal - totals.calories;
 
  // ---------- Save food ----------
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
        source: food.source,
        barcode: food.barcode || null,
      };
      const { data, error } = await supabase
        .from('food_logs')
        .insert(row)
        .select()
        .single();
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
    if (error) {
      setFoodLogs(prev);
      flash('bad', 'Could not delete');
    }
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
 
  // ---------- Manual flow ----------
  const handleManualParse = async () => {
    const q = manualText.trim();
    if (!q) return;
    setParsingManual(true);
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
 
  // ---------- Voice exercise flow ----------
  const startListening = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      flash('bad', 'Speech recognition not supported on this device');
      return;
    }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => setListening(true);
    rec.onerror = (e) => {
      setListening(false);
      flash('bad', `Mic error: ${e.error || 'unknown'}`);
    };
    rec.onend = () => setListening(false);
    rec.onresult = async (event) => {
      const transcript = event.results[0][0].transcript.toLowerCase();
      await handleTranscript(transcript);
    };
    recognitionRef.current = rec;
    try {
      rec.start();
    } catch (e) {
      setListening(false);
      flash('bad', 'Could not start mic');
    }
  };
 
  const handleTranscript = async (transcript) => {
    let bonus = 0;
    const tags = [];
    if (/\b(lift|heavy)\b/.test(transcript)) {
      bonus += LIFT_BONUS;
      tags.push('lift');
    }
    if (/\b(run|cardio)\b/.test(transcript)) {
      bonus += CARDIO_BONUS;
      tags.push('cardio');
    }
    try {
      const row = {
        log_date: date,
        transcript,
        tags: tags.join(','),
        calorie_bonus: bonus,
      };
      const { data, error } = await supabase
        .from('exercise_logs')
        .insert(row)
        .select()
        .single();
      if (error) throw error;
      setExerciseLogs((prev) => [data, ...prev]);
      if (bonus > 0) {
        flash('good', `+${bonus} kcal (${tags.join(' + ')})`);
      } else {
        flash('warn', 'Logged, no keywords matched');
      }
    } catch (e) {
      flash('bad', `Save failed: ${e.message}`);
    }
  };
 
  // ---------- Render ----------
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
              {new Date().toLocaleDateString(undefined, {
                weekday: 'long',
                month: 'short',
                day: 'numeric',
              })}
            </p>
          </div>
          <div className="flex flex-col items-end">
            <Pill tone="good">Recomp</Pill>
            <span className="text-[10px] text-zinc-500 mt-1">10–11% BF target</span>
          </div>
        </header>
 
        {/* Banner */}
        {banner && (
          <div
            className={classNames(
              'mb-4 rounded-xl px-4 py-2.5 text-sm border',
              banner.type === 'good' && 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
              banner.type === 'bad' && 'bg-rose-500/10 text-rose-300 border-rose-500/20',
              banner.type === 'warn' && 'bg-amber-500/10 text-amber-300 border-amber-500/20',
              banner.type === 'default' && 'bg-zinc-800/60 text-zinc-300 border-zinc-700'
            )}
          >
            {banner.msg}
          </div>
        )}
 
        {/* Gauge card */}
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
              <div
                className={classNames(
                  'text-lg font-semibold tabular-nums',
                  remaining < 0 ? 'text-rose-400' : 'text-zinc-100'
                )}
              >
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
 
        {/* Macros card */}
        <Card className="mb-4">
          <SectionTitle>Macros</SectionTitle>
          <div className="space-y-4">
            <MacroBar label="Protein" value={totals.protein} goal={PROTEIN_GOAL} accent="emerald" />
            <MacroBar label="Carbs" value={totals.carbs} goal={null} accent="sky" />
            <MacroBar label="Fats" value={totals.fats} goal={null} accent="amber" />
          </div>
        </Card>
 
        {/* Log food card */}
        <Card className="mb-4">
          <SectionTitle>Log food</SectionTitle>
 
          <div className="flex gap-2 mb-3">
            <Button className="flex-1" onClick={() => setScannerOpen(true)}>
              Scan barcode
            </Button>
          </div>
 
          <div className="space-y-2">
            <label className="text-xs text-zinc-500">Describe a meal</label>
            <textarea
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder='e.g. "half a pound of ground beef and 2 eggs"'
              rows={2}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50 resize-none"
            />
            <Button
              variant="ghost"
              className="w-full"
              onClick={handleManualParse}
              disabled={parsingManual || !manualText.trim()}
            >
              {parsingManual ? <Spinner /> : 'Parse & preview'}
            </Button>
          </div>
          <div className="mt-4 space-y-2">
  <label className="text-xs text-zinc-500">Or enter macros manually</label>

  <input
    placeholder="Food name"
    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
    value={manualMacros.name}
    onChange={(e) =>
      setManualMacros({ ...manualMacros, name: e.target.value })
    }
  />

  <div className="grid grid-cols-4 gap-2">
    <input
      placeholder="kcal"
      className="bg-zinc-950 border border-zinc-800 rounded-xl px-2 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
      value={manualMacros.calories}
      onChange={(e) =>
        setManualMacros({ ...manualMacros, calories: e.target.value })
      }
    />
    <input
      placeholder="P"
      className="bg-zinc-950 border border-zinc-800 rounded-xl px-2 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
      value={manualMacros.protein}
      onChange={(e) =>
        setManualMacros({ ...manualMacros, protein: e.target.value })
      }
    />
    <input
      placeholder="C"
      className="bg-zinc-950 border border-zinc-800 rounded-xl px-2 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
      value={manualMacros.carbs}
      onChange={(e) =>
        setManualMacros({ ...manualMacros, carbs: e.target.value })
      }
    />
    <input
      placeholder="F"
      className="bg-zinc-950 border border-zinc-800 rounded-xl px-2 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
      value={manualMacros.fats}
      onChange={(e) =>
        setManualMacros({ ...manualMacros, fats: e.target.value })
      }
    />
  </div>

  <Button
    variant="ghost"
    className="w-full"
    disabled={!manualMacros.calories}
    onClick={() => {
      setPendingFood({
        name: manualMacros.name || 'Manual entry',
        calories: Number(manualMacros.calories || 0),
        protein: Number(manualMacros.protein || 0),
        carbs: Number(manualMacros.carbs || 0),
        fats: Number(manualMacros.fats || 0),
        source: 'manual',
      });
      setManualMacros({
        name: '',
        calories: '',
        protein: '',
        carbs: '',
        fats: '',
      });
    }}
  >
    Add manually
  </Button>
</div>
        </Card>
 
        {/* Exercise card */}
        <Card className="mb-4">
          <SectionTitle>
            Log training
            <span className="ml-2 text-[10px] normal-case text-zinc-500">
              say "heavy lift" or "cardio run"
            </span>
          </SectionTitle>
          <button
            onClick={startListening}
            disabled={listening}
            className={classNames(
              'w-full rounded-xl py-4 flex items-center justify-center gap-3 transition-all active:scale-[0.99]',
              listening
                ? 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
                : 'bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100'
            )}
          >
            <span
              className={classNames(
                'w-3 h-3 rounded-full',
                listening ? 'bg-rose-400 animate-pulse' : 'bg-emerald-400'
              )}
            />
            <span className="text-sm font-medium">
              {listening ? 'Listening…' : 'Tap to log training by voice'}
            </span>
          </button>
        </Card>
 
        {/* Food log history */}
        <Card className="mb-4">
          <SectionTitle right={<Pill>{foodLogs.length} items</Pill>}>
            Today's food
          </SectionTitle>
          {loading ? (
            <div className="flex justify-center py-6"><Spinner /></div>
          ) : foodLogs.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">
              No food logged yet — scan a barcode or describe a meal to get started.
            </p>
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
                  <button
                    onClick={() => deleteFood(f.id)}
                    className="text-xs text-zinc-500 hover:text-rose-400 shrink-0"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
 
        {/* Exercise log history */}
        <Card>
          <SectionTitle right={<Pill>{exerciseLogs.length} logs</Pill>}>
            Today's training
          </SectionTitle>
          {loading ? (
            <div className="flex justify-center py-6"><Spinner /></div>
          ) : exerciseLogs.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">
              No training logged yet.
            </p>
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
                  {e.tags && (
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500 mt-1">
                      {e.tags.replace(',', ' · ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
 
      {/* Scanner overlay */}
      {scannerOpen && (
        <BarcodeScanner
          onClose={() => setScannerOpen(false)}
          onDetected={handleBarcode}
        />
      )}
 
      {/* Confirm food overlay */}
      {pendingFood && (
        <ConfirmFoodModal
          food={pendingFood}
          onCancel={() => setPendingFood(null)}
          onConfirm={() => saveFood(pendingFood)}
          saving={savingFood}
        />
      )}
    </div>
  );
}
 
