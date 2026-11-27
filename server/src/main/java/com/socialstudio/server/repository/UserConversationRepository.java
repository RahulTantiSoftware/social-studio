package com.socialstudio.server.repository;

import com.socialstudio.server.domain.UserConversation;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface UserConversationRepository extends JpaRepository<UserConversation, String> {
    List<UserConversation> findByUserIdOrderByLinkedAtDesc(String userId);
    Optional<UserConversation> findByAgyConversationId(String agyConversationId);
    boolean existsByAgyConversationId(String agyConversationId);
}
