package com.socialstudio.server.security;

import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory sliding-window rate limiter to stop brute-force password guessing
 * and registration/waitlist bot spam without requiring external Redis infrastructure.
 */
@Service
public class LoginRateLimiterService {

    private static final int MAX_LOGIN_FAILURES = 5;
    private static final long LOGIN_WINDOW_SECONDS = 15 * 60L; // 15 minutes

    private static final int MAX_REGISTRATIONS_PER_IP = 5;
    private static final long REGISTER_WINDOW_SECONDS = 60 * 60L; // 1 hour

    private final Map<String, Deque<Long>> loginFailures = new ConcurrentHashMap<>();
    private final Map<String, Deque<Long>> registerAttempts = new ConcurrentHashMap<>();

    public boolean isLoginBlocked(String ip, String username) {
        long now = Instant.now().getEpochSecond();
        return countRecent(loginFailures, "ip:" + normalize(ip), now, LOGIN_WINDOW_SECONDS) >= MAX_LOGIN_FAILURES
                || countRecent(loginFailures, "user:" + normalize(username), now, LOGIN_WINDOW_SECONDS) >= MAX_LOGIN_FAILURES;
    }

    public void recordLoginFailure(String ip, String username) {
        long now = Instant.now().getEpochSecond();
        addEvent(loginFailures, "ip:" + normalize(ip), now, LOGIN_WINDOW_SECONDS);
        addEvent(loginFailures, "user:" + normalize(username), now, LOGIN_WINDOW_SECONDS);
    }

    public void clearLoginFailures(String ip, String username) {
        loginFailures.remove("user:" + normalize(username));
        loginFailures.remove("ip:" + normalize(ip));
    }

    public boolean allowRegistration(String ip) {
        long now = Instant.now().getEpochSecond();
        String key = "reg:" + normalize(ip);
        if (countRecent(registerAttempts, key, now, REGISTER_WINDOW_SECONDS) >= MAX_REGISTRATIONS_PER_IP) {
            return false;
        }
        addEvent(registerAttempts, key, now, REGISTER_WINDOW_SECONDS);
        return true;
    }

    private int countRecent(Map<String, Deque<Long>> store, String key, long now, long windowSeconds) {
        Deque<Long> q = store.get(key);
        if (q == null) return 0;
        synchronized (q) {
            prune(q, now - windowSeconds);
            return q.size();
        }
    }

    private void addEvent(Map<String, Deque<Long>> store, String key, long now, long windowSeconds) {
        Deque<Long> q = store.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            prune(q, now - windowSeconds);
            q.addLast(now);
        }
    }

    private void prune(Deque<Long> q, long cutoff) {
        while (!q.isEmpty() && q.peekFirst() < cutoff) {
            q.pollFirst();
        }
    }

    private String normalize(String s) {
        return s == null ? "unknown" : s.trim().toLowerCase();
    }
}
