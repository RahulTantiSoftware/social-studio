package com.socialstudio.server.repository;

import com.socialstudio.server.domain.ElevenLabsApiKey;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface ElevenLabsApiKeyRepository extends JpaRepository<ElevenLabsApiKey, String> {
    List<ElevenLabsApiKey> findAllByOrderByActiveDescCreatedAtDesc();
    Optional<ElevenLabsApiKey> findFirstByActiveTrue();
}
