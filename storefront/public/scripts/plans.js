// Plans page: switches between the fixed-cost and pay-as-you-go sections.
// Loaded by views/plans.hbs at the end of the page, after the sections it shows and hides.
const tabPills = document.querySelectorAll('.tab-pill');
const sections = {
  'fixed-section': document.getElementById('fixed-section'),
  'payg-section':  document.getElementById('payg-section'),
};

tabPills.forEach(pill => {
  pill.addEventListener('click', () => {
    tabPills.forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    const target = pill.dataset.target;
    Object.entries(sections).forEach(([id, el]) => {
      el.style.display = id === target ? '' : 'none';
    });
  });
});
