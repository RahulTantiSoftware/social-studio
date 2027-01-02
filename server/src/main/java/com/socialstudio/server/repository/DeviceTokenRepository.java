package com.socialstudio.server.repository;

import com.socialstudio.server.domain.DeviceToken;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface DeviceTokenRepository extends JpaRepository<DeviceToken, String> {
    List<DeviceToken> findByUserId(String userId);
    Optional<DeviceToken> findByToken(String token);
    void deleteByTokenAndUserId(String token, String userId);
    void deleteByUserId(String userId);
}
