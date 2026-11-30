package com.socialstudio.server.repository;

import com.socialstudio.server.domain.ChatMessage;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ChatMessageRepository extends JpaRepository<ChatMessage, String> {
    List<ChatMessage> findByConversationIdOrderByCreatedAtAsc(String conversationId);
    boolean existsByConversationIdAndSourceTurnId(String conversationId, String sourceTurnId);
    long countByConversationId(String conversationId);
}
