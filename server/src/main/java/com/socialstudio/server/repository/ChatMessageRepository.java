package com.socialstudio.server.repository;

import com.socialstudio.server.domain.ChatMessage;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;

public interface ChatMessageRepository extends JpaRepository<ChatMessage, String> {
    List<ChatMessage> findByConversationIdOrderByCreatedAtAsc(String conversationId);
    boolean existsByConversationIdAndSourceTurnId(String conversationId, String sourceTurnId);
    long countByConversationId(String conversationId);

    @Query("SELECT m FROM ChatMessage m WHERE m.conversation.id = :convId ORDER BY m.createdAt DESC, m.id DESC")
    List<ChatMessage> findLatestPage(@Param("convId") String convId, Pageable pageable);

    @Query("SELECT m FROM ChatMessage m WHERE m.conversation.id = :convId "
            + "AND (m.createdAt < :beforeCreatedAt OR (m.createdAt = :beforeCreatedAt AND m.id < :beforeId)) "
            + "ORDER BY m.createdAt DESC, m.id DESC")
    List<ChatMessage> findOlderPage(
            @Param("convId") String convId,
            @Param("beforeCreatedAt") Instant beforeCreatedAt,
            @Param("beforeId") String beforeId,
            Pageable pageable
    );

    @Query("SELECT m FROM ChatMessage m WHERE m.conversation.id = :convId "
            + "AND m.createdAt < :beforeCreatedAt "
            + "ORDER BY m.createdAt DESC, m.id DESC")
    List<ChatMessage> findOlderBeforeTime(
            @Param("convId") String convId,
            @Param("beforeCreatedAt") Instant beforeCreatedAt,
            Pageable pageable
    );
}
