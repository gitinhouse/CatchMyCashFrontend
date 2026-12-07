'use client';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useSearchStore } from '../store/searchStore';
import axios from 'axios';
import { useRouter } from 'next/navigation';
import {
  Search,
  Globe,
  Shield,
  Zap,
  Eye,
  EyeOff,
  Lock,
  ArrowRight,
  AlertTriangle,
  DollarSign,
} from 'lucide-react';
import { Button } from '../components/uicomponents/Button';
import { InputField } from '../components/uicomponents/InputField';
import { clearVerifiedEmail } from '../lib/verifiedEmail';
import {
  clearClientSession,
  isSessionExpired,
  readStoredSession,
  renewStoredSession,
  settleSignOut,
} from '../lib/session';

const SESSION_NOTICES = {
  expired: 'Your session has expired. Please sign in again.',
  invalid: 'Your sign-in is no longer valid. Please sign in again.',
  signed_out: 'You have been signed out. Please sign in again.',
  not_admin: 'This account does not have admin access. Please sign in with an admin account.',
};

/** Where to go after signing in: only a page inside the admin console. */
function safeAdminPath(value) {
  return typeof value === 'string' && /^\/admin(?:[/?#]|$)/.test(value) ? value : null;
}

const ErrorPopup = ({ message, onClose }) => {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm z-50"
        >
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.8, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 20 }}
            className="bg-white border border-[#E8E6E3] shadow-xl rounded-2xl p-6 max-w-sm w-full text-center"
          >
            <AlertTriangle className="h-10 w-10 text-[#E1261C] mx-auto mb-3" />
            <h2 className="text-xl font-semibold text-[#0A0A0A] mb-2 font-['Fraunces']">
              Login Failed
            </h2>
            <p className="text-[#4A4A4A] mb-4">{message}</p>
            <button
              onClick={onClose}
              className="bg-[#E1261C] hover:bg-[#B11912] text-white px-4 py-2 rounded-lg transition-colors font-semibold"
            >
              Close
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

const UserLogin = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [validationError, setValidationError] = useState('');
  const { setUserLogin, resetAll } = useSearchStore();
  const [popupMessage, setPopupMessage] = useState('');
  const [sessionNotice, setSessionNotice] = useState('');
  const [nextPath, setNextPath] = useState(null);
  const router = useRouter();

  const clearPreviousSession = () => {
    // Clear Zustand so previous user details are not reused
    resetAll();

    // Clear persisted session keys before storing fresh login data
    const sessionKeys = [
      'userLogin',
      'userData',
      'userAgreement',
      'userCase',
      'userAllDocs',
      'propertyData',
      'ownPropertyIds',
      'signedDoc',
      'filledAgreementDoc',
    ];

    sessionKeys.forEach((key) => localStorage.removeItem(key));
  };

  useEffect(() => {
    if (validationError && (email.trim() || password.trim())) {
      setValidationError('');
    }
  }, [email, password, validationError]);

useEffect(() => {
  let cancelled = false;

  // Sent here because a session ended (or to come back to an admin page).
  const params = new URLSearchParams(window.location.search);
  const next = safeAdminPath(params.get('next'));
  setSessionNotice(SESSION_NOTICES[params.get('reason')] || '');
  setNextPath(next);

  const resume = (savedLogin) => {
    setUserLogin(savedLogin);
    // An admin goes back to the admin page they came from. Everyone else goes
    // home, and the Home component takes them on from there based on their
    // progress ('Old' users to documents/tracking, 'New' ones to the landing
    // page with the option to continue).
    router.replace(next && savedLogin.user?.type === 'Admin' ? next : '/');
  };

  (async () => {
    try {
      const savedLogin = readStoredSession();
      if (!savedLogin?.user) return;

      if (!isSessionExpired(savedLogin)) {
        resume(savedLogin);
        return;
      }

      // An admin stays signed in until they sign out: renew it.
      if (savedLogin.user.type === 'Admin') {
        const result = await renewStoredSession(savedLogin.token);
        if (cancelled) return;
        if (result.ok) {
          resume(result.session);
          return;
        }
        // Server out of reach: nothing is decided, so nothing is dropped.
        if (!result.final) return;
        clearClientSession();
        setSessionNotice(SESSION_NOTICES[result.reason] || SESSION_NOTICES.expired);
        return;
      }

      // An expired sign-in would bounce straight back here from every page:
      // drop it and let them sign in again.
      clearClientSession();
      setSessionNotice(SESSION_NOTICES.expired);
    } catch (error) {
      console.error('Failed to restore login session:', error);
    }
  })();

  return () => {
    cancelled = true;
  };
}, [router, setUserLogin]);

  const handleSearch = async () => {
    setValidationError('');

    const missingFields = [];
    if (!email.trim()) missingFields.push('Email-Id');
    if (!password.trim()) missingFields.push('Password');

    if (missingFields.length > 0) {
      if (missingFields.length === 1) {
        setValidationError(`Please enter your ${missingFields[0]}`);
      } else if (missingFields.length === 2) {
        setValidationError(
          `Please enter your ${missingFields[0]} and ${missingFields[1]}`,
        );
      } else {
        setValidationError(
          `Please fill in all required fields: ${missingFields.join(', ')}`,
        );
      }
      return;
    }

    const payload = {
      userEmail: email.trim(),
      userPassword: password.trim(),
    };

    setIsSearching(true);
    window.scrollTo(0, 0);

    // Clear old session before fetching/storing new login details
    clearPreviousSession();

    try {
      // A sign-out still on its way would clear this sign-in's session cookie.
      await settleSignOut();
      const { data } = await axios.post('/api/login', payload);
      setUserLogin(data);
      // When the token arrived, by this device's clock: its expiry is timed
      // from here, so a device clock that is off does not cut a session short.
      localStorage.setItem('userLogin', JSON.stringify({ ...data, received_at: Date.now() }));
      // Any guest verification from before signing in is now irrelevant: the
      // account's own address is what claims are filed under.
      clearVerifiedEmail();
      window.dispatchEvent(new Event('authChange'));
      console.log(data?.user?.type);
      if (data?.user?.type === 'User') {
        router.push('/?step=documents');
      } else {
        router.push(nextPath || '/admin');
      }
    } catch (error) {
      console.error(error);
      let msg = 'Invalid credentials. Please check your email or password.';
      if (error?.response?.data?.message) msg = error.response.data.message;

      setPopupMessage(msg);
      setValidationError('');
      setIsSearching(false);
    }
  };      

  const isFormValid = email.trim().length > 0 && password.trim().length > 0;

  return (
    <div
      className="min-h-screen bg-[#F7F5F2]"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {/* Header */}
      {/* <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="bg-white border-b border-[#E8E6E3] shadow-sm"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-[#E1261C] rounded-lg flex items-center justify-center">
              <DollarSign className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-[#0A0A0A] font-['Fraunces']">CatchMyCash</h1>
              <p className="text-[#4A4A4A] mt-1">
                California's Premier Unclaimed Property Recovery Service
              </p>
            </div>
          </div>
        </div>
      </motion.div> */}

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <AnimatePresence mode="wait">
          <motion.div
            key="search-form"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
          >
            {/* Login Form Card */}
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.6 }}
              className="bg-white border border-[#E8E6E3] rounded-xl shadow-md hover:shadow-lg transition-all duration-300 p-8 mb-8 relative overflow-hidden"
            >
              {/* Animated border glow - red themed */}
              <motion.div
                className="absolute inset-0 border-2 border-[#E1261C]/0 rounded-xl pointer-events-none"
                animate={{
                  borderColor: [
                    'rgba(225, 38, 28, 0)',
                    'rgba(225, 38, 28, 0.15)',
                    'rgba(225, 38, 28, 0)',
                  ],
                }}
                transition={{ duration: 3, repeat: Infinity }}
              />

              <div className="text-center mb-8 relative z-10">
                <motion.div
                  whileHover={{ scale: 1.1, rotate: 360 }}
                  transition={{ duration: 0.6 }}
                  className="inline-block"
                >
                  <div className="w-16 h-16 bg-[#FCE9E7] rounded-full flex items-center justify-center mx-auto mb-4">
                    <Search className="h-8 w-8 text-[#E1261C]" />
                  </div>
                </motion.div>
                <motion.h2
                  className="text-3xl font-bold text-[#0A0A0A] mb-4 font-['Fraunces']"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.2 }}
                >
                  Sign{' '}
                  <span className="text-[#E1261C] italic font-normal">In</span>
                </motion.h2>
              </div>

              <motion.div
                className="max-w-lg mx-auto space-y-6"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.6 }}
              >
                {sessionNotice && (
                  <div
                    role="status"
                    className="p-3 bg-[#FFF8EC] border border-[#F3DFB4] rounded-lg text-[#7A4F00] text-sm flex items-center gap-2"
                  >
                    <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {sessionNotice}
                  </div>
                )}

                {/* Validation Error */}
                <AnimatePresence>
                  {validationError && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95, y: -10 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: -10 }}
                      className="p-3 bg-[#FCE9E7] border border-[#E1261C]/20 rounded-lg text-[#E1261C] text-sm flex items-center gap-2"
                    >
                      <AlertTriangle className="h-4 w-4" />
                      {validationError}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Divider */}
                <motion.div
                  className="flex items-center gap-3 py-2"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.8 }}
                >
                  <div className="flex-1 h-px bg-gradient-to-r from-transparent via-[#E1261C] to-transparent" />
                  <span className="text-sm text-[#4A4A4A] flex items-center gap-2 font-['JetBrains_Mono']">
                    <Eye className="h-4 w-4 text-[#E1261C]" />
                    Enter Sign In details
                  </span>
                  <div className="flex-1 h-px bg-gradient-to-r from-transparent via-[#E1261C] to-transparent" />
                </motion.div>

                <div className="flex flex-col gap-4 mx-auto w-full">
                  {/* Email Field */}
                  <motion.div className="relative w-full">
                    <label className="block text-sm font-medium text-[#0A0A0A] mb-2 font-['JetBrains_Mono']">
                      Email-Id *
                    </label>
                    <InputField
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Enter Email-Id"
                      className={`w-full text-[#0A0A0A] placeholder-[#888888] border-2 rounded-lg transition-all duration-300 focus:outline-none ${
                        email.trim()
                          ? 'border-[#E1261C]/50 focus:border-[#E1261C]'
                          : 'border-[#E8E6E3] focus:border-[#E1261C]'
                      }`}
                      onKeyPress={(e) =>
                        e.key === 'Enter' && isFormValid && handleSearch()
                      }
                      disabled={isSearching}
                    />
                    {email.trim() && (
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="absolute right-3 top-9 text-[#E1261C]"
                      >
                        ✓
                      </motion.div>
                    )}
                  </motion.div>

                  {/* Password Field */}
                  <motion.div className="relative w-full">
                    <label className="block text-sm font-medium text-[#0A0A0A] mb-2 font-['JetBrains_Mono']">
                      Password *
                    </label>
                    <InputField
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter Password"
                      className={`w-full pr-20 text-[#0A0A0A] placeholder-[#888888] border-2 rounded-lg transition-all duration-300 focus:outline-none ${
                        password.trim()
                          ? 'border-[#E1261C]/50 focus:border-[#E1261C]'
                          : 'border-[#E8E6E3] focus:border-[#E1261C]'
                      }`}
                      onKeyPress={(e) =>
                        e.key === 'Enter' && isFormValid && handleSearch()
                      }
                      disabled={isSearching}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      disabled={isSearching}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                      title={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-9 text-[#888888] hover:text-[#E1261C] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                    {password.trim() && (
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="absolute right-10 top-9 text-[#E1261C]"
                      >
                        ✓
                      </motion.div>
                    )}
                  </motion.div>
                </div>

                {/* Form Status */}
                <motion.div
                  className="text-center text-sm"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 1.4 }}
                >
                  {isFormValid ? (
                    <motion.span
                      className="text-[#E1261C] flex items-center justify-center gap-2"
                      initial={{ scale: 0.9 }}
                      animate={{ scale: 1 }}
                    >
                      <span className="w-2 h-2 bg-[#E1261C] rounded-full"></span>
                      Ready to sign in
                    </motion.span>
                  ) : (
                    <span className="text-[#888888]">
                      Fill in all required fields to Login
                    </span>
                  )}
                </motion.div>

                  <div className="text-right -mt-2">
                    <button
                      type="button"
                      onClick={() => router.push('/forgotPassword')}
                      className="text-sm text-[#E1261C] hover:text-[#B11912] font-medium transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>

                {/* Submit Button */}
                <motion.div
                  whileHover={isFormValid ? { scale: 1.02 } : {}}
                  whileTap={isFormValid ? { scale: 0.98 } : {}}
                >
                  <button
                    onClick={handleSearch}
                    className={`w-full py-4 text-lg font-semibold rounded-xl transition-all duration-300 flex items-center justify-center gap-3 ${
                      isFormValid && !isSearching
                        ? 'bg-[#E1261C] text-white hover:bg-[#B11912] shadow-md hover:shadow-lg'
                        : 'bg-[#D4D4D4] text-[#888888] cursor-not-allowed'
                    }`}
                    disabled={!isFormValid || isSearching}
                  >
                    <span className="relative z-10 flex items-center justify-center gap-3">
                      {isSearching ? (
                        <>
                          <motion.div
                            animate={{ rotate: 360 }}
                            transition={{
                              duration: 1,
                              repeat: Infinity,
                              ease: 'linear',
                            }}
                            className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full"
                          />
                          Signing in...
                        </>
                      ) : isFormValid ? (
                        <>
                          Sign-In
                          <ArrowRight className="h-5 w-5 transition-transform" />
                        </>
                      ) : (
                        <>
                          Sign-In
                          <Lock className="h-5 w-5" />
                        </>
                      )}
                    </span>
                  </button>
                </motion.div>
              </motion.div>
            </motion.div>

            {/* Features - Red Themed */}
            <div className="grid md:grid-cols-3 gap-6">
              {[
                {
                  icon: Globe,
                  title: '52+ Database Search',
                  desc: 'SCO, banks, insurance, utilities, address history',
                  delay: 0.8,
                },
                {
                  icon: Shield,
                  title: 'Bank-Level Security',
                  desc: '256-bit encryption protects your data',
                  delay: 1.0,
                },
                {
                  icon: Zap,
                  title: 'Lightning Fast',
                  desc: 'Complete search in under 5 seconds',
                  delay: 1.2,
                },
              ].map((feature, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: feature.delay }}
                  whileHover={{ scale: 1.05, y: -5 }}
                  className="bg-white p-6 text-center border border-[#E8E6E3] rounded-xl shadow-md hover:shadow-lg transition-all duration-300 group"
                >
                  <motion.div
                    whileHover={{ scale: 1.2, rotate: 360 }}
                    transition={{ duration: 0.6 }}
                    className="w-12 h-12 bg-[#FCE9E7] rounded-full flex items-center justify-center mx-auto mb-3"
                  >
                    <feature.icon className="h-6 w-6 text-[#E1261C]" />
                  </motion.div>
                  <h3 className="font-semibold mb-2 text-[#0A0A0A] group-hover:text-[#E1261C] transition-colors">
                    {feature.title}
                  </h3>
                  <div className="text-[#4A4A4A] text-sm group-hover:text-[#0A0A0A] transition-colors">
                    {feature.desc}
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </AnimatePresence>

        <ErrorPopup
          message={popupMessage}
          onClose={() => {
            setPopupMessage('');
            setEmail('');
            setPassword('');
          }}
        />
      </div>
    </div>
  );
};

export default UserLogin;
