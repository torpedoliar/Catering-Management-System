import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

const CHECK_INTERVAL_MS = 2 * 60 * 1000;
const INITIAL_DELAY_MS = 10 * 1000;
const IDLE_RELOAD_MS = 60 * 1000;

/**
 * Polls /build-meta.json so 24/7 operator and admin PCs pick up new deploys
 * without a manual hard refresh. Never steals focus or interrupts active scans;
 * auto-reloads only after 60s of inactivity (guarded against reload loops).
 */
export function UpdatePrompt() {
    const [remoteBuildId, setRemoteBuildId] = useState<string | null>(null);
    const lastActivityRef = useRef(Date.now());
    const currentBuild = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : '';

    useEffect(() => {
        if (Capacitor.isNativePlatform() || !import.meta.env.PROD || !currentBuild) return;

        let cancelled = false;
        const markActive = () => {
            lastActivityRef.current = Date.now();
        };

        const checkVersion = async () => {
            try {
                const res = await fetch('/build-meta.json', { cache: 'no-store' });
                if (!res.ok) return;
                const data = (await res.json()) as { buildId?: string };
                if (cancelled || !data?.buildId || data.buildId === currentBuild) return;
                setRemoteBuildId(data.buildId);
            } catch {
                // Transient network error — retry on next tick.
            }
        };

        const onVisible = () => {
            if (document.visibilityState === 'visible') {
                void checkVersion();
            }
        };

        const initialTimer = window.setTimeout(() => void checkVersion(), INITIAL_DELAY_MS);
        const pollTimer = window.setInterval(() => void checkVersion(), CHECK_INTERVAL_MS);
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', checkVersion);
        window.addEventListener('keydown', markActive, { passive: true });
        window.addEventListener('pointerdown', markActive, { passive: true });
        window.addEventListener('touchstart', markActive, { passive: true });

        return () => {
            cancelled = true;
            window.clearTimeout(initialTimer);
            window.clearInterval(pollTimer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('online', checkVersion);
            window.removeEventListener('keydown', markActive);
            window.removeEventListener('pointerdown', markActive);
            window.removeEventListener('touchstart', markActive);
        };
    }, [currentBuild]);

    // Auto-reload unattended tabs after 60s of inactivity when no dialog is open.
    useEffect(() => {
        if (!remoteBuildId) return;
        const guardKey = `updateReloadedFor:${remoteBuildId}`;

        const timer = window.setInterval(() => {
            if (Date.now() - lastActivityRef.current < IDLE_RELOAD_MS) return;
            if (document.querySelector('dialog[open]')) return;
            try {
                if (sessionStorage.getItem(guardKey)) return;
                sessionStorage.setItem(guardKey, '1');
            } catch {
                // sessionStorage unavailable — fall back to manual button only.
                return;
            }
            window.location.reload();
        }, 5_000);

        return () => window.clearInterval(timer);
    }, [remoteBuildId]);

    if (!remoteBuildId) return null;

    const handleReload = () => {
        try {
            sessionStorage.setItem(`updateReloadedFor:${remoteBuildId}`, '1');
        } catch {
            // ignore
        }
        window.location.reload();
    };

    return (
        <div
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed bottom-20 right-4 z-[70] md:bottom-5"
        >
            <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-[#fde68a] bg-[#1c1917] px-4 py-2.5 text-sm text-[#fff] shadow-lg">
                <span className="font-medium">Versi baru tersedia</span>
                <button
                    type="button"
                    onClick={handleReload}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f59e0b] px-3 py-1.5 text-xs font-bold text-[#1c1917] hover:bg-[#d97706] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fde68a]"
                >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Muat ulang
                </button>
            </div>
        </div>
    );
}
