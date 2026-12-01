package com.socialstudio.server.realtime;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

@Service
public class SseHubService {

    private record ClientEmitter(String userId, boolean isAdmin, SseEmitter emitter) {}

    private final List<ClientEmitter> clients = new CopyOnWriteArrayList<>();

    public SseEmitter subscribe(String userId, boolean isAdmin) {
        SseEmitter emitter = new SseEmitter(0L);
        ClientEmitter entry = new ClientEmitter(userId, isAdmin, emitter);
        clients.add(entry);

        Runnable cleanup = () -> clients.remove(entry);
        emitter.onCompletion(cleanup);
        emitter.onTimeout(cleanup);
        emitter.onError(e -> cleanup.run());

        try {
            emitter.send(SseEmitter.event().name("connected").data(Map.of("ok", true)));
        } catch (IOException e) {
            clients.remove(entry);
        }
        return emitter;
    }

    public void broadcastAll(String eventName, Object payload) {
        for (ClientEmitter client : clients) {
            sendSafe(client, eventName, payload);
        }
    }

    public void sendToUserOrAdmin(String targetUserId, String eventName, Object payload) {
        for (ClientEmitter client : clients) {
            if (client.isAdmin() || client.userId().equals(targetUserId)) {
                sendSafe(client, eventName, payload);
            }
        }
    }

    public void sendToAdmins(String eventName, Object payload) {
        for (ClientEmitter client : clients) {
            if (client.isAdmin()) {
                sendSafe(client, eventName, payload);
            }
        }
    }

    /**
     * Keep mobile 4G/5G & Nginx SSE connections alive indefinitely during long video renders.
     */
    @Scheduled(fixedRate = 15000)
    public void sendHeartbeats() {
        for (ClientEmitter client : clients) {
            try {
                client.emitter().send(SseEmitter.event().comment("keepalive"));
            } catch (Exception e) {
                clients.remove(client);
            }
        }
    }

    private void sendSafe(ClientEmitter client, String eventName, Object payload) {
        try {
            client.emitter().send(SseEmitter.event().name(eventName).data(payload));
        } catch (Exception e) {
            clients.remove(client);
        }
    }
}
