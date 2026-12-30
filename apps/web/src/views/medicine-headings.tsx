import './Medicine.css'

export function MedicineDetailsHeading() {
  return (
    <div className='medicine-heading'>
      <h2>Подробности по темам</h2>
      <p>
        Результаты, графики и прежние назначения. Разделы отсортированы по дате
        последней записи.
      </p>
    </div>
  )
}

export function MedicineReferenceHeading() {
  return (
    <div className='medicine-heading'>
      <h2>Справочная информация</h2>
    </div>
  )
}
