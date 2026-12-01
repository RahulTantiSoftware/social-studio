package com.socialstudio.server.repository;

import com.socialstudio.server.domain.CreditTransaction;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface CreditTransactionRepository extends JpaRepository<CreditTransaction, String> {
    List<CreditTransaction> findByUserIdOrderByCreatedAtDesc(String userId, Pageable pageable);
    boolean existsByUserIdAndType(String userId, CreditTransaction.TxType type);
    boolean existsByReferenceIdAndType(String referenceId, CreditTransaction.TxType type);
    void deleteByUserId(String userId);
}
