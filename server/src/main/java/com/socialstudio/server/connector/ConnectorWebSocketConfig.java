package com.socialstudio.server.connector;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
public class ConnectorWebSocketConfig implements WebSocketConfigurer {

    private final ConnectorWebSocketHandler handler;

    public ConnectorWebSocketConfig(ConnectorWebSocketHandler handler) {
        this.handler = handler;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(handler, "/ws/connector").setAllowedOrigins("*");
    }
}
