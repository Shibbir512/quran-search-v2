import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';

interface FirebaseAuthContextValue {
  user: User | null;
  emailVerified: boolean;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  authSuccess: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
  clearAuthMessages: () => void;
}

const FirebaseAuthContext = createContext<FirebaseAuthContextValue | null>(null);

function mapAuthErrorToBengali(err: any, fallback: string): string {
  const code = String(err?.code || '');
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়। আবার যাচাই করুন।';
    case 'auth/invalid-email':
      return 'সঠিক ইমেইল ঠিকানা লিখুন।';
    case 'auth/email-already-in-use':
      return 'এই ইমেইল দিয়ে ইতিমধ্যেই একটি অ্যাকাউন্ট তৈরি আছে। অনুগ্রহ করে লগইন করুন।';
    case 'auth/weak-password':
      return 'পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।';
    case 'auth/too-many-requests':
      return 'অতিরিক্ত বার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।';
    case 'auth/network-request-failed':
      return 'ইন্টারনেট সংযোগে সমস্যা হচ্ছে। সংযোগ যাচাই করে আবার চেষ্টা করুন।';
    case 'auth/operation-not-allowed':
      return 'এই লগইন পদ্ধতিটি বর্তমানে সক্রিয় নয়। প্রশাসকের সাথে যোগাযোগ করুন।';
    case 'auth/popup-closed-by-user':
      return 'লগইন উইন্ডো বন্ধ হয়ে গেছে। আবার চেষ্টা করুন।';
    case 'auth/popup-blocked':
      return 'ব্রাউজার পপ-আপ ব্লক করেছে। পপ-আপ অনুমতি দিয়ে আবার চেষ্টা করুন।';
    case 'auth/unauthorized-domain': {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      return host
        ? `এই ডোমেইনটি (${host}) Firebase-এ অনুমোদিত নয়। Firebase Console → Authentication → Settings → Authorized domains-এ এই ডোমেইনটি যোগ করুন।`
        : 'এই ডোমেইনটি Firebase-এ অনুমোদিত নয়। Authorized Domains যাচাই করুন।';
    }
    default:
      return fallback;
  }
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccess, setAuthSuccess] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setEmailVerified(Boolean(currentUser?.emailVerified));
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const clearAuthMessages = () => {
    setAuthError(null);
    setAuthSuccess(null);
  };

  const signInWithGoogle = async () => {
    clearAuthMessages();
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      console.error('Google Sign-In error:', err?.code || 'unknown');
      setAuthError(
        mapAuthErrorToBengali(err, 'Google দিয়ে লগইন করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।')
      );
    } finally {
      setSigningIn(false);
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    clearAuthMessages();
    setSigningIn(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err: any) {
      console.error('Email Sign-In error:', err?.code || 'unknown');
      setAuthError(
        mapAuthErrorToBengali(err, 'লগইন করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।')
      );
    } finally {
      setSigningIn(false);
    }
  };

  const signUpWithEmail = async (email: string, password: string) => {
    clearAuthMessages();
    setSigningIn(true);
    try {
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      try {
        await sendEmailVerification(credential.user);
      } catch (verifyErr: any) {
        console.error('Verification email error:', verifyErr?.code || 'unknown');
      }
      setAuthSuccess(
        'অ্যাকাউন্ট তৈরি হয়েছে। আপনার ইমেইলে ভেরিফিকেশন লিংক পাঠানো হয়েছে।'
      );
    } catch (err: any) {
      console.error('Email Sign-Up error:', err?.code || 'unknown');
      setAuthError(
        mapAuthErrorToBengali(err, 'অ্যাকাউন্ট তৈরি করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।')
      );
    } finally {
      setSigningIn(false);
    }
  };

  const resetPassword = async (email: string): Promise<boolean> => {
    clearAuthMessages();
    setSigningIn(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setAuthSuccess(
        'পাসওয়ার্ড রিসেট করার লিংক আপনার ইমেইলে পাঠানো হয়েছে। ইনবক্স বা স্প্যাম ফোল্ডার চেক করুন।'
      );
      return true;
    } catch (err: any) {
      console.error('Password reset error:', err?.code || 'unknown');
      setAuthError(
        mapAuthErrorToBengali(err, 'পাসওয়ার্ড রিসেট লিংক পাঠানো যায়নি। আবার চেষ্টা করুন।')
      );
      return false;
    } finally {
      setSigningIn(false);
    }
  };

  const resendVerificationEmail = async () => {
    clearAuthMessages();
    const current = auth.currentUser;
    if (!current) return;
    try {
      await sendEmailVerification(current);
      setAuthSuccess('ভেরিফিকেশন ইমেইল আবার পাঠানো হয়েছে। ইনবক্স ও স্প্যাম ফোল্ডার চেক করুন।');
    } catch (err: any) {
      console.error('Resend verification error:', err?.code || 'unknown');
      setAuthError(
        mapAuthErrorToBengali(err, 'ভেরিফিকেশন ইমেইল পাঠানো যায়নি। কিছুক্ষণ পর চেষ্টা করুন।')
      );
    }
  };

  const refreshVerificationStatus = async (): Promise<boolean> => {
    clearAuthMessages();
    const current = auth.currentUser;
    if (!current) return false;
    try {
      await current.reload();
      const verified = Boolean(auth.currentUser?.emailVerified);
      if (verified && auth.currentUser) {
        // Force ID token refresh so Firestore rules receive email_verified: true immediately
        await auth.currentUser.getIdToken(true);
      }
      setUser(auth.currentUser);
      setEmailVerified(verified);
      return verified;
    } catch (err: any) {
      console.error('Refresh verification error:', err?.code || 'unknown');
      setAuthError(
        mapAuthErrorToBengali(err, 'ভেরিফিকেশন অবস্থা যাচাই করা যায়নি। আবার চেষ্টা করুন।')
      );
      return false;
    }
  };

  const signOutUser = async () => {
    clearAuthMessages();
    try {
      await signOut(auth);
    } catch (err: any) {
      console.error('Sign out error:', err?.code || 'unknown');
    }
  };

  return (
    <FirebaseAuthContext.Provider
      value={{
        user,
        emailVerified,
        authReady,
        signingIn,
        authError,
        authSuccess,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resetPassword,
        resendVerificationEmail,
        refreshVerificationStatus,
        signOutUser,
        clearAuthError: () => setAuthError(null),
        clearAuthMessages,
      }}
    >
      {children}
    </FirebaseAuthContext.Provider>
  );
};

export const useFirebaseAuth = (): FirebaseAuthContextValue => {
  const ctx = useContext(FirebaseAuthContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside FirebaseProvider');
  }
  return ctx;
};
