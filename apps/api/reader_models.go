package main

import (
	"strings"
	"universe-api/internal/reader"
	"universe-api/internal/storage"
)

// Each model selects the scalar fields and collections visible in this profile.
// A dotted selector reads a field of an embedded object without exposing the
// rest of the object. Unknown import fields are private by default.
type readModel struct {
	key, title, fields string
	children           []readModel
}

func model(key, title, fields string, children ...readModel) readModel {
	return readModel{key, title, fields, children}
}
func texts(key, title string) readModel { return model(key, title, "value") }

type readSection struct {
	id, title, description string
	models                 []readModel
}

var readerSections = []readSection{
	{"general", "Общее", "Платёжные реквизиты и документы с метаданными, ссылками и подписями.", []readModel{
		model("billing", "Платёжные реквизиты", "summary note source oneLine local", model("fields", "Реквизиты", "label value")),
		model("document", "Документ", "manifest.path manifest.size manifest.modified metadata.title metadata.gist metadata.date metadata.series link link.url link.path link.duplicateOf canonicalKey",
			texts("manifest.same", "Другие пути"), texts("manifest.sigs", "Пути подписей"),
			model("signatures", "Подписи", "legacyKey canonicalKey link link.url link.path link.duplicateOf")),
	}},
	{"medicine", "Медицина", "Медицинские карточки, назначения, обследования, история, темы и приложения.", []readModel{
		model("medicine", "Медицинские сведения", "updated source driveFolder",
			model("recentCare", "Последний приём", "date doctor prescription", texts("followup", "Дальнейшие шаги")),
			model("kidney", "Почки", "", model("studies", "Исследования", "date kind place size dims bosniak adrenal adrenalDims note"), model("consults", "Консультации", "id date who place diagnosis", texts("plan", "План")), texts("other", "Другие сведения")),
			model("labDates", "Даты анализов", "key label lab"), model("labCategories", "Категории анализов", "id title"),
			model("labs", "Лабораторные анализы", "id cat name unit lo hi note text", model("values", "Значения", "date value v lo hi")),
			model("otherTests", "Другие обследования", "date name result"),
			model("gi", "ЖКТ", "complaints diet", model("diagnoses", "Диагнозы", "code text"), model("stool", "Показатели", "name a b bad"), texts("stoolDates", "Даты")),
			model("allergy", "Аллергия", "date test ige positiveCount", model("items", "Результаты", "name molecule value group"), texts("notes", "Заметки")),
			model("meds", "Лекарства", "date doctor", model("items", "Препараты", "name dose duration ongoing"), texts("lifestyle", "Образ жизни"), texts("risks", "Риски")),
			model("thirst", "Жажда", "summary", model("days", "Дни", "date total night", model("entries", "Записи", "time value"))),
			model("teeth", "Стоматология", "date what how"),
			model("insurance", "Страховка", "current.company current.via current.from current.to current.city current.accident previous", model("current.phones", "Телефоны", "label value"), texts("current.covers", "Покрытие")),
			model("topics", "Темы", "id title color"), model("timeline", "История здоровья", "id date topic title text place document followup approx"),
			model("newDriveDocuments", "Приложения", "name url date"), model("files", "Архив", "id folder", texts("items", "Файлы"))),
	}},
	{"travel", "Поездки", "Поездки, пункты маршрута и личный разговорник, когда он доступен.", []readModel{
		model("trip", "Поездка", "id title from to summary drive"),
		model("event", "Пункт поездки", "tripId item.kind item.date item.from item.to item.dep item.arr item.arrDate item.fromMap item.toMap item.carrier item.number item.name item.city item.time item.title item.note item.map", model("item.documents", "Документы поездки", "label url")),
		model("phrasebook", "Разговорник", "baseLanguageTag", model("languages", "Языки", "id label tag direction"), model("categories", "Категории", "id title"),
			model("phrases", "Фразы", "id meaning categoryId context", model("variants", "Переводы", "id languageId text pronunciation register usageNote"))),
	}},
	{"catalog", "Каталог", "Категории, карточки и характеристики предметов.", []readModel{
		model("catalog", "Категория каталога", "id title", model("entries", "Карточки", "id title summary note source.label source.url", model("specs", "Характеристики", "label value"))),
	}},
	{"random", "Разное", "Политические заметки, правила именования и примеры.", []readModel{
		model("politics", "Политические заметки", "label summary principle compass.economic compass.social updated", model("sections", "Темы", "id title summary color", model("items", "Позиции", "topic position"))),
		model("naming", "Правила именования", "", model("rules", "Правила", "title text", texts("ex", "Примеры")), model("examples", "Примеры переименования", "bad good")),
	}},
}

func (s readSection) info() reader.Section {
	info := reader.Section{ID: s.id, Title: s.title, Description: s.description}
	for _, m := range s.models {
		if storage.ContentKind(m.key).Valid() {
			info.Types = append(info.Types, m.key)
		}
	}
	return info
}

func readerModel(kind storage.ContentKind) (readSection, readModel, bool) {
	if kind.Valid() {
		for _, section := range readerSections {
			for _, m := range section.models {
				if string(kind) == m.key {
					return section, m, true
				}
			}
		}
	}
	return readSection{}, readModel{}, false
}
func (m readModel) selectors() []string { return strings.Fields(m.fields) }
