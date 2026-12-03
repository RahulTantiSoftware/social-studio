package com.socialstudio.server.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "user_conversations")
public class UserConversation {

    public enum RunState {
        IDLE, RUNNING
    }

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @ManyToOne(fetch = FetchType.EAGER, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private User user;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "connector_node_id")
    private ConnectorNode connectorNode;

    @Column(nullable = false, unique = true, length = 128)
    private String agyConversationId;

    @Column(length = 200)
    private String title;

    @Column(length = 500)
    private String watchedVideoDir;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private RunState runState = RunState.IDLE;

    @Column(length = 16)
    private String executionMode = "LOCAL";

    @Column(length = 80)
    private String model;

    @Column(length = 24)
    private String chatType = "VIDEO";

    @Column(nullable = false)
    private long lastSyncedOffset = 0L;

    @Column(nullable = false, updatable = false)
    private Instant linkedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }

    public User getUser() { return user; }
    public void setUser(User user) { this.user = user; }

    public ConnectorNode getConnectorNode() { return connectorNode; }
    public void setConnectorNode(ConnectorNode connectorNode) { this.connectorNode = connectorNode; }

    public String getAgyConversationId() { return agyConversationId; }
    public void setAgyConversationId(String agyConversationId) { this.agyConversationId = agyConversationId; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }

    public String getWatchedVideoDir() { return watchedVideoDir; }
    public void setWatchedVideoDir(String watchedVideoDir) { this.watchedVideoDir = watchedVideoDir; }

    public RunState getRunState() { return runState; }
    public void setRunState(RunState runState) { this.runState = runState; }

    public String getExecutionMode() {
        return "REMOTE".equalsIgnoreCase(executionMode) ? "REMOTE" : "LOCAL";
    }
    public void setExecutionMode(String executionMode) {
        this.executionMode = "REMOTE".equalsIgnoreCase(executionMode) ? "REMOTE" : "LOCAL";
    }

    public String getModel() { return model; }
    public void setModel(String model) {
        this.model = (model != null && !model.isBlank()) ? model.trim() : null;
    }

    public String getChatType() {
        if ("ANALYZE".equalsIgnoreCase(chatType)) return "ANALYZE";
        if ("PROMPT_ENGINEER".equalsIgnoreCase(chatType)) return "PROMPT_ENGINEER";
        if ("FLOW_PROMPT".equalsIgnoreCase(chatType)) return "FLOW_PROMPT";
        if ("FLOW_ANALYZE".equalsIgnoreCase(chatType)) return "FLOW_ANALYZE";
        if ("FLOW_VIDEO".equalsIgnoreCase(chatType)) return "FLOW_VIDEO";
        return "VIDEO";
    }
    public void setChatType(String chatType) {
        if ("ANALYZE".equalsIgnoreCase(chatType)) {
            this.chatType = "ANALYZE";
        } else if ("PROMPT_ENGINEER".equalsIgnoreCase(chatType)) {
            this.chatType = "PROMPT_ENGINEER";
        } else if ("FLOW_PROMPT".equalsIgnoreCase(chatType)) {
            this.chatType = "FLOW_PROMPT";
        } else if ("FLOW_ANALYZE".equalsIgnoreCase(chatType)) {
            this.chatType = "FLOW_ANALYZE";
        } else if ("FLOW_VIDEO".equalsIgnoreCase(chatType)) {
            this.chatType = "FLOW_VIDEO";
        } else {
            this.chatType = "VIDEO";
        }
    }

    public boolean isFlowChat() {
        String ct = getChatType();
        return "FLOW_PROMPT".equals(ct) || "FLOW_ANALYZE".equals(ct) || "FLOW_VIDEO".equals(ct);
    }

    public long getLastSyncedOffset() { return lastSyncedOffset; }
    public void setLastSyncedOffset(long lastSyncedOffset) { this.lastSyncedOffset = lastSyncedOffset; }

    public Instant getLinkedAt() { return linkedAt; }
    public void setLinkedAt(Instant linkedAt) { this.linkedAt = linkedAt; }
}
