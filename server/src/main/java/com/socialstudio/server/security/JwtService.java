package com.socialstudio.server.security;

import com.socialstudio.server.domain.User;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class JwtService {

    public record JwtClaims(String userId, String username, String role, long exp, int tokenVersion) {}

    private static final String HEADER_B64 = Base64.getUrlEncoder().withoutPadding()
            .encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));

    private static final Pattern STRING_CLAIM = Pattern.compile("\"([a-zA-Z]+)\":\"([^\"]*)\"");
    private static final Pattern EXP_CLAIM = Pattern.compile("\"exp\":(\\d+)");
    private static final Pattern TV_CLAIM = Pattern.compile("\"tv\":(\\d+)");

    private final byte[] secretBytes;
    private final long expirationSeconds;

    public JwtService(
            @Value("${app.jwt.secret}") String secret,
            @Value("${app.jwt.expiration-seconds:604800}") long expirationSeconds
    ) {
        this.secretBytes = secret.getBytes(StandardCharsets.UTF_8);
        this.expirationSeconds = expirationSeconds;
    }

    public String generateToken(User user) {
        long exp = Instant.now().getEpochSecond() + expirationSeconds;
        String payloadJson = String.format(
                "{\"uid\":\"%s\",\"sub\":\"%s\",\"role\":\"%s\",\"tv\":%d,\"exp\":%d}",
                escape(user.getId()),
                escape(user.getUsername()),
                escape(user.getRole().name()),
                user.getTokenVersion(),
                exp
        );
        String payloadB64 = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(payloadJson.getBytes(StandardCharsets.UTF_8));
        String signingInput = HEADER_B64 + "." + payloadB64;
        String sigB64 = sign(signingInput);
        return signingInput + "." + sigB64;
    }

    public Optional<JwtClaims> verify(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        String[] parts = token.split("\\.");
        if (parts.length != 3) {
            return Optional.empty();
        }
        // Reject tampered headers (e.g. alg:none downgrade attempts)
        if (!HEADER_B64.equals(parts[0])) {
            return Optional.empty();
        }
        String signingInput = parts[0] + "." + parts[1];
        String expectedSig = sign(signingInput);
        if (!MessageDigest.isEqual(
                expectedSig.getBytes(StandardCharsets.UTF_8),
                parts[2].getBytes(StandardCharsets.UTF_8))) {
            return Optional.empty();
        }
        try {
            String payload = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
            String uid = null, sub = null, role = null;
            Matcher m = STRING_CLAIM.matcher(payload);
            while (m.find()) {
                switch (m.group(1)) {
                    case "uid" -> uid = m.group(2);
                    case "sub" -> sub = m.group(2);
                    case "role" -> role = m.group(2);
                }
            }
            Matcher expMatcher = EXP_CLAIM.matcher(payload);
            if (!expMatcher.find() || uid == null || sub == null || role == null) {
                return Optional.empty();
            }
            long exp = Long.parseLong(expMatcher.group(1));
            if (Instant.now().getEpochSecond() > exp) {
                return Optional.empty();
            }
            int tv = 1;
            Matcher tvMatcher = TV_CLAIM.matcher(payload);
            if (tvMatcher.find()) {
                tv = Integer.parseInt(tvMatcher.group(1));
            }
            return Optional.of(new JwtClaims(uid, sub, role, exp, tv));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    private String sign(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secretBytes, "HmacSHA256"));
            byte[] raw = mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to sign JWT", e);
        }
    }

    private String escape(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
