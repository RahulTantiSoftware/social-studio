package com.socialstudio.server.repository;

import com.socialstudio.server.domain.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface UserRepository extends JpaRepository<User, String> {
    Optional<User> findByUsername(String username);
    Optional<User> findByGoogleSub(String googleSub);
    Optional<User> findByEmailIgnoreCase(String email);
    List<User> findAllByGoogleSubOrderByCreatedAtAsc(String googleSub);
    List<User> findAllByEmailIgnoreCaseOrderByCreatedAtAsc(String email);
    boolean existsByUsername(String username);
    boolean existsByUsernameIgnoreCase(String username);
    long countByRoleAndSubscriptionStatusNot(User.Role role, String excludedStatus);

    @Query("SELECT COUNT(u) FROM User u WHERE u.role = :role AND u.deletedAt IS NULL AND (u.subscriptionStatus IS NULL OR UPPER(u.subscriptionStatus) <> UPPER(:excludedStatus))")
    long countActiveSlots(@Param("role") User.Role role, @Param("excludedStatus") String excludedStatus);

    List<User> findByPurgeAtBefore(Instant cutoff);
}
