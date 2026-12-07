import { createCustomer, listCustomers } from "./crm.service.js";
import { sendError } from "../../lib/errors.js";

export const listContacts = async (req, res) => {
  try {
    const contacts = await listCustomers(req.user.tenantId);
    res.json(contacts);
  } catch (error) {
    sendError(res, error, "error");
  }
};

export const createContact = async (req, res) => {
  try {
    const contact = await createCustomer(req.user.tenantId, req.body);
    res.status(201).json(contact);
  } catch (error) {
    sendError(res, error, "error");
  }
};