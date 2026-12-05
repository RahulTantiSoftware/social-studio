package com.socialstudio.server.security;

import com.socialstudio.server.domain.User;
import com.socialstudio.server.repository.UserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

@Component
public class JwtAuthFilter extends OncePerRequestFilter {

    private final JwtService jwtService;
    private final UserRepository userRepository;
    private final String connectorToken;

    public JwtAuthFilter(
            JwtService jwtService,
            UserRepository userRepository,
            @Value("${app.connector.token:}") String connectorToken
    ) {
        this.jwtService = jwtService;
        this.userRepository = userRepository;
        this.connectorToken = connectorToken != null ? connectorToken.trim() : "";
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String token = extractToken(request);
        if (token != null) {
            boolean authenticated = false;
            var claimsOpt = jwtService.verify(token);
            if (claimsOpt.isPresent()) {
                var claims = claimsOpt.get();
                var userOpt = userRepository.findById(claims.userId())
                        .filter(User::isActive)
                        .filter(u -> u.getTokenVersion() == claims.tokenVersion());
                if (userOpt.isPresent()) {
                    setAuth(userOpt.get());
                    authenticated = true;
                }
            }
            // Allow trusted local PC connector agent to call publish endpoints with CONNECTOR_TOKEN
            if (!authenticated && isConnectorPublishRequest(request) && matchesConnectorToken(token)) {
                userRepository.findAll().stream()
                        .filter(u -> u.isActive() && u.getRole() == User.Role.ADMIN)
                        .findFirst()
                        .ifPresent(this::setAuth);
            }
        }
        filterChain.doFilter(request, response);
    }

    private void setAuth(User user) {
        var auth = new UsernamePasswordAuthenticationToken(
                user,
                null,
                List.of(new SimpleGrantedAuthority("ROLE_" + user.getRole().name()))
        );
        SecurityContextHolder.getContext().setAuthentication(auth);
    }

    private boolean isConnectorPublishRequest(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (path == null) return false;
        String method = request.getMethod();
        if ("POST".equalsIgnoreCase(method) && (
                path.matches("^/api/media/[^/]+/publish$")
                || path.equals("/api/youtube/thumbnail")
                || path.matches("^/api/publish-jobs/[^/]+/thumbnail$")
                || path.matches("^/api/connector/flow-asset/[^/]+$")
                || path.equals("/api/connector/flow-progress")
                || path.equals("/api/connector/flow-asset-upload")
                || path.equals("/api/connector/flow-drive-status")
        )) {
            return true;
        }
        return "GET".equalsIgnoreCase(method) && path.startsWith("/api/publish-jobs");
    }

    private boolean matchesConnectorToken(String candidate) {
        if (connectorToken.isEmpty() || candidate == null || candidate.isEmpty()) return false;
        return MessageDigest.isEqual(
                connectorToken.getBytes(StandardCharsets.UTF_8),
                candidate.getBytes(StandardCharsets.UTF_8)
        );
    }

    private String extractToken(HttpServletRequest request) {
        String authHeader = request.getHeader("Authorization");
        if (authHeader != null && authHeader.startsWith("Bearer ")) {
            return authHeader.substring(7).trim();
        }
        String connectorHeader = request.getHeader("X-Connector-Token");
        if (connectorHeader != null && !connectorHeader.isBlank()) {
            return connectorHeader.trim();
        }
        String queryToken = request.getParameter("access_token");
        if (queryToken != null && !queryToken.isBlank()) {
            return queryToken.trim();
        }
        return null;
    }
}
