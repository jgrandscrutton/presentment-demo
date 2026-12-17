'use strict';

/**
 * The routing rules page's views: the signed-out read-only map with sign-in, the
 * signed-in editor, and the two guards that decide which one a request gets.
 * Used by routing-rules.js. Copy and view models come from presentation/route-mapping.js.
 */

const {
  buildRouteMappingViewModel,
  NOTICE_COPY,
  problemView,
  safeCatalogState,
} = require('../presentation/route-mapping');
const { validCsrf } = require('./presenter-session');

function createRoutingRulesPages({ passcode, policyWriter, service }) {
  // Signed-out pages show the read-only routing map from the cached catalog
  // state. Reading it never refreshes the catalog or calls Braintree.
  function loginModel(req, additions = {}) {
    return {
      ...buildRouteMappingViewModel(safeCatalogState(service())),
      layout: false,
      title: 'Routing rules',
      loginMode: true,
      passcodeConfigured: Boolean(passcode),
      csrfToken: req.presenter.csrf,
      ...additions,
    };
  }

  async function editorModel(req, additions = {}) {
    const state = safeCatalogState(service());
    let baselineAvailable = false;
    if (typeof state?.gatewayMerchantId === 'string') {
      try {
        baselineAvailable = await policyWriter.hasBaseline({
          merchantId: state.gatewayMerchantId,
        });
      } catch {
        baselineAvailable = false;
      }
    }
    return {
      layout: false,
      loginMode: false,
      csrfToken: req.presenter.csrf,
      notice: NOTICE_COPY[req.query?.notice] || null,
      ...buildRouteMappingViewModel(state, {
        baselineAvailable,
        submittedAssignments: additions.submittedAssignments,
      }),
      ...additions,
    };
  }

  function requireAuthentication(req, res, next) {
    if (req.presenter?.authenticated === true) return next();
    return res.status(401).render('routing-rules', loginModel(req, {
      authenticationRequired: true,
    }));
  }

  function requireCsrf(req, res, next) {
    if (validCsrf(req.presenter?.csrf, req.body?._csrf)) return next();
    return res.status(403).render('routing-rules', {
      ...(req.presenter?.authenticated === true
        ? {
            layout: false,
            loginMode: false,
            title: 'Routing rules',
            catalogAvailable: false,
            hasRoutes: false,
          }
        : loginModel(req)),
      problem: problemView('FORM_EXPIRED'),
    });
  }

  async function showPage(req, res, next) {
    try {
      if (req.presenter?.authenticated !== true) {
        return res.status(200).render('routing-rules', loginModel(req));
      }
      return res.render('routing-rules', await editorModel(req));
    } catch (error) {
      return next(error);
    }
  }

  return {
    editorModel,
    loginModel,
    requireAuthentication,
    requireCsrf,
    showPage,
  };
}

module.exports = { createRoutingRulesPages };
