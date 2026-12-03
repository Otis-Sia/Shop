'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { User as FirebaseUser } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { subscribeToAuthChanges, getUserProfile, logout as apiLogout, User } from '@/lib/api/auth';

interface AuthContextType {
  firebaseUser: FirebaseUser | null;
  profile: User | null;
  role: 'customer' | 'admin' | 'merchant' | 'guest';
  loading: boolean;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  firebaseUser: null,
  profile: null,
  role: 'guest',
  loading: true,
  refreshProfile: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<User | null>(null);
  const [role, setRole] = useState<'customer' | 'admin' | 'merchant' | 'guest'>('guest');
  const [loading, setLoading] = useState(true);

  const fetchProfile = useCallback(async (uid: string) => {
    try {
      const userProfile = await getUserProfile(uid);
      if (userProfile) {
        setProfile(userProfile);
        setRole((userProfile.role as 'customer' | 'admin' | 'merchant') || 'customer');
      } else {
        setProfile(null);
        setRole('customer');
      }
    } catch (err) {
      console.error('Failed to fetch user profile:', err);
      setRole('customer');
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await fetchProfile(auth.currentUser.uid);
    }
  }, [fetchProfile]);

  const logout = useCallback(async () => {
    await apiLogout();
    setFirebaseUser(null);
    setProfile(null);
    setRole('guest');
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToAuthChanges(async (user) => {
      setFirebaseUser(user);
      if (user) {
        await fetchProfile(user.uid);
      } else {
        setProfile(null);
        setRole('guest');
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [fetchProfile]);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        role,
        loading,
        refreshProfile,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
