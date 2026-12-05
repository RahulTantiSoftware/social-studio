package com.socialstudio.server.connector;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.net.URI;

@Component
public class ConnectorWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(ConnectorWebSocketHandler.class);

    private final ConnectorHubService hubService;

    public ConnectorWebSocketHandler(ConnectorHubService hubService) {
        this.hubService = hubService;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        session.setTextMessageSizeLimit(8 * 1024 * 1024);
        session.setBinaryMessageSizeLimit(8 * 1024 * 1024);
        String token = extractToken(session);
        if (!hubService.verifyToken(token)) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Invalid connector token"));
            return;
        }
        hubService.onConnected(session);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        try {
            hubService.handleIncomingMessage(session, message.getPayload());
        } catch (Exception ex) {
            log.error("Unhandled error processing connector WebSocket message (keeping session alive): {}", ex.getMessage(), ex);
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        hubService.onDisconnected(session);
    }

    private String extractToken(WebSocketSession session) {
        var authHeaders = session.getHandshakeHeaders().get("Authorization");
        if (authHeaders != null && !authHeaders.isEmpty()) {
            String header = authHeaders.getFirst();
            if (header.startsWith("Bearer ")) {
                return header.substring(7).trim();
            }
        }
        URI uri = session.getUri();
        if (uri != null && uri.getQuery() != null) {
            for (String pair : uri.getQuery().split("&")) {
                String[] kv = pair.split("=", 2);
                if (kv.length == 2 && "token".equals(kv[0])) {
                    return kv[1];
                }
            }
        }
        return null;
    }
}
