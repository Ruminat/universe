package mcpserver

import "universe-api/internal/contentfields"

type (
	documentEdit      = contentfields.DocumentEdit[*string]
	tripEdit          = contentfields.TripEdit[*string]
	tripItemEdit      = contentfields.TripItemEdit[contentfields.TripItem]
	billingEdit       = contentfields.BillingEdit
	catalogEdit       = contentfields.CatalogEdit
	namingEdit        = contentfields.NamingEdit
	politicsEdit      = contentfields.PoliticsEdit
	medicalRecord     = contentfields.MedicalRecord
	medicalAttachment = contentfields.MedicalAttachment
)
