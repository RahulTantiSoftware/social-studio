package com.socialstudio.server.repository;

import com.socialstudio.server.domain.CreditPack;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface CreditPackRepository extends JpaRepository<CreditPack, String> {
    Optional<CreditPack> findByCodeIgnoreCase(String code);
    List<CreditPack> findByActiveTrueOrderBySortOrderAsc();
    List<CreditPack> findAllByOrderBySortOrderAsc();
}
