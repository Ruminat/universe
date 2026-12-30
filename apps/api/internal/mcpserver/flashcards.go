package mcpserver

import (
	"context"
	"net/http"
	"universe-api/internal/storage"
)

type CreateFlashcardInput struct {
	storage.FlashcardDraft
	IdempotencyKey string `json:"idempotencyKey" jsonschema:"Unique key up to 128 bytes. Reuse it only to retry the same card creation."`
}

type CreateFlashcardResult struct {
	ID int64 `json:"id"`
}

func (s *Service) createFlashcard(ctx context.Context, input CreateFlashcardInput) (CreateFlashcardResult, error) {
	receipt, err := s.mutate(ctx, storage.FlashcardWriteScope, http.MethodPost, "/flashcards", input.IdempotencyKey, input.FlashcardDraft)
	return CreateFlashcardResult{ID: receipt.Value}, err
}

func (s *Service) listFlashcards(ctx context.Context, input storage.FlashcardQuery) (storage.FlashcardPage, error) {
	limit, err := (PageInput{Limit: input.Limit}).size()
	if err != nil {
		return storage.FlashcardPage{}, err
	}
	input.Limit = limit
	var page storage.FlashcardPage
	err = s.read(ctx, storage.FlashcardReadScope, http.MethodPost, "/flashcards/list", nil, input, &page)
	return page, err
}
