import React, { useState } from 'react';
import {
  BookOpen,
  Cloud,
  Printer,
  ListChecks,
  Mail,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  ArrowLeft,
} from 'lucide-react';
import { useFirebaseAuth } from './FirebaseAuthContext';
import emblemImg from '../src/assets/images/madrasa_board_emblem_1797670489278.jpg';

const features = [
  {
    icon: <BookOpen className="w-4 h-4 text-teal-700" />,
    title: 'নির্ভুল ১৫ লাইন হাফেজী সার্চ',
    desc: 'পারা/পৃষ্ঠা বা সূরার নাম অনুযায়ী নির্দিষ্ট আয়াত নির্বাচন',
  },
  {
    icon: <Printer className="w-4 h-4 text-teal-700" />,
    title: 'পরিচ্ছন্ন A5 Landscape (210×148mm) প্রিন্ট',
    desc: 'বাংলা ও আরবি ফন্টে পরীক্ষার উপযোগী প্রশ্নপত্র প্রিন্ট ও PDF',
  },
  {
    icon: <ListChecks className="w-4 h-4 text-teal-700" />,
    title: 'কাস্টম প্রশ্ন ব্যাংক',
    desc: 'নিজস্ব তাজবীদ ও মাসায়েল প্রশ্ন যোগ ও ব্যবস্থাপনা',
  },
  {
    icon: <Cloud className="w-4 h-4 text-teal-700" />,
    title: 'সকল ডিভাইসে ক্লাউড সিঙ্ক',
    desc: 'মোবাইল ও কম্পিউটারে নিরাপদে আপনার প্রশ্নপত্র সংরক্ষিত',
  },
];

type AuthMode = 'signin' | 'signup' | 'reset';

const AuthGate: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    signingIn,
    authError,
    authSuccess,
    clearAuthMessages,
  } = useFirebaseAuth();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    clearAuthMessages();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthMessages();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setLocalError('সঠিক ইমেইল ঠিকানা লিখুন।');
      return;
    }

    if (mode === 'reset') {
      await resetPassword(trimmedEmail);
      return;
    }

    if (!password) {
      setLocalError('পাসওয়ার্ড লিখুন।');
      return;
    }

    if (mode === 'signup') {
      if (password.length < 6) {
        setLocalError('পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('দুইটি পাসওয়ার্ড একরকম হয়নি।');
        return;
      }
      await signUpWithEmail(trimmedEmail, password);
      return;
    }

    await signInWithEmail(trimmedEmail, password);
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-[#F6F7F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Left: Board identity & overview */}
        <div className="md:col-span-6 p-6 sm:p-10 flex flex-col justify-between bg-slate-50/70 border-b md:border-b-0 md:border-r border-slate-200">
          <div>
            <div className="flex items-center gap-3.5 mb-6">
              <div className="w-14 h-14 rounded-xl bg-white border border-slate-200 p-1 flex-shrink-0 overflow-hidden">
                <img
                  src={emblemImg}
                  alt="তানযীমূল মাদারিসিল ক্বাওমিয়া নরসিংদী লোগো"
                  className="w-full h-full object-contain"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">
                  তানযীমূল মাদারিসিল ক্বাওমিয়া নরসিংদী
                </h1>
                <p className="text-sm text-slate-500">কুরআন প্রশ্নপত্র ব্যবস্থাপনা ড্যাশবোর্ড</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              {features.map((item) => (
                <div key={item.title} className="space-y-1">
                  <div className="flex items-center gap-2">
                    {item.icon}
                    <h3 className="text-sm font-semibold text-slate-800">{item.title}</h3>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed pl-6">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <p className="text-xs text-slate-400 mt-8 pt-4 border-t border-slate-200/80">
            নরসিংদী জেলা ক্বওমী মাদরাসা পরিষদ
          </p>
        </div>

        {/* Right: Email/Password + Google Sign-in */}
        <div className="md:col-span-6 p-6 sm:p-8 flex flex-col justify-center">
          {mode === 'reset' ? (
            <div className="mb-4">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800 mb-3"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>লগইনে ফিরে যান</span>
              </button>
              <h2 className="text-xl font-bold text-slate-900">পাসওয়ার্ড রিসেট করুন</h2>
              <p className="text-sm text-slate-600 mt-1">
                আপনার নিবন্ধিত ইমেইল লিখুন। আমরা পাসওয়ার্ড রিসেট লিংক পাঠিয়ে দেব।
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-1 mb-4">
                <h2 className="text-xl font-bold text-slate-900">
                  {mode === 'signin' ? 'অ্যাকাউন্টে প্রবেশ করুন' : 'নতুন অ্যাকাউন্ট তৈরি করুন'}
                </h2>
                <p className="text-sm text-slate-600">
                  {mode === 'signin'
                    ? 'ইমেইল ও পাসওয়ার্ড অথবা Google দিয়ে লগইন করুন।'
                    : 'ইমেইল ভেরিফিকেশনের মাধ্যমে প্রশ্নপত্র সংরক্ষণ ও সম্পাদনা করুন।'}
                </p>
              </div>

              {/* Mode toggle tabs */}
              <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-lg mb-4">
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className={`py-1.5 text-sm font-semibold rounded-md transition-colors ${
                    mode === 'signin'
                      ? 'bg-white text-teal-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  লগইন
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className={`py-1.5 text-sm font-semibold rounded-md transition-colors ${
                    mode === 'signup'
                      ? 'bg-white text-teal-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  নতুন অ্যাকাউন্ট
                </button>
              </div>
            </>
          )}

          {activeError && (
            <div className="mb-3 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
              {activeError}
            </div>
          )}

          {authSuccess && (
            <div className="mb-3 p-3 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 text-sm">
              {authSuccess}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3" noValidate>
            <div>
              <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 mb-1">
                ইমেইল
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="example@email.com"
                  disabled={signingIn}
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 disabled:bg-slate-100"
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700">
                    পাসওয়ার্ড
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-xs font-medium text-teal-700 hover:text-teal-800 hover:underline"
                    >
                      পাসওয়ার্ড ভুলে গেছেন?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'অন্তত ৬ অক্ষর' : 'আপনার পাসওয়ার্ড'}
                    disabled={signingIn}
                    className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 disabled:bg-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  পাসওয়ার্ড নিশ্চিত করুন
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="পাসওয়ার্ডটি আবার লিখুন"
                    disabled={signingIn}
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 disabled:bg-slate-100"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={signingIn}
              className="w-full flex items-center justify-center gap-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 text-white font-semibold py-2.5 px-4 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
            >
              {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {signingIn
                  ? 'অপেক্ষা করুন...'
                  : mode === 'signin'
                    ? 'ইমেইল দিয়ে লগইন করুন'
                    : mode === 'signup'
                      ? 'অ্যাকাউন্ট তৈরি করুন'
                      : 'রিসেট লিংক পাঠান'}
              </span>
            </button>
          </form>

          {mode !== 'reset' && (
            <>
              <div className="relative my-4">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="px-2.5 bg-white text-slate-500">অথবা</span>
                </div>
              </div>

              <button
                type="button"
                onClick={signInWithGoogle}
                disabled={signingIn}
                className="w-full flex items-center justify-center gap-3 bg-white hover:bg-slate-50 border border-slate-300 disabled:bg-slate-100 text-slate-800 font-semibold py-2.5 px-4 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
              >
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>Google দিয়ে লগইন করুন</span>
              </button>
            </>
          )}

          <p className="text-xs text-slate-500 mt-4 text-center">
            আপনার সংরক্ষিত তথ্য শুধুমাত্র আপনার অ্যাকাউন্টেই দৃশ্যমান থাকবে।
          </p>
        </div>
      </div>
    </div>
  );
};

export default AuthGate;
