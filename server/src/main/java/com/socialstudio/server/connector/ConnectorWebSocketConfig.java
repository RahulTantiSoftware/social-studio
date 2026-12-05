package com.socialstudio.server.connector;

import jakarta.websocket.server.ServerContainer;
import org.springframework.boot.web.servlet.ServletContextInitializer;
import org.springframework.context.annotation.Bean;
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

    @Bean
    public ServletContextInitializer webSocketBufferCustomizer() {
        return servletContext -> {
            Object attr = servletContext.getAttribute("jakarta.websocket.server.ServerContainer");
            if (attr instanceof ServerContainer container) {
                container.setDefaultMaxTextMessageBufferSize(10 * 1024 * 1024);
                container.setDefaultMaxBinaryMessageBufferSize(10 * 1024 * 1024);
            }
        };
    }
}
