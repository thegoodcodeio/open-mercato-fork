export type CustomerGroupsService = {
  resolveGroups(input: {
    customerId: string | null
    customerIds?: string[]
    tenantId: string
    at?: Date
  }): Promise<{ groupIds: string[] }>
}
