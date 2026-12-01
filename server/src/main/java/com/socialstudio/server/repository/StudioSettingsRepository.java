package com.socialstudio.server.repository;

import com.socialstudio.server.domain.StudioSettings;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudioSettingsRepository extends JpaRepository<StudioSettings, String> {
}
