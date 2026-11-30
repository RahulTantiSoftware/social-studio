package com.socialstudio.server.repository;

import com.socialstudio.server.domain.User;
import org.springframework.data.jpa.repository.JpaRepository;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface UserRepository extends JpaRepository<User, String> {
    Optional<User> findByUsername(String username);
    Optional<User> findByGoogleSub(String googleSub);
    Optional<User> findByEmailIgnoreCase(String email);
    boolean existsByUsername(String username);
    long countByRoleAndSubscriptionStatusNot(User.Role role, String excludedStatus);
    List<User> findByPurgeAtBefore(Instant cutoff);
}
